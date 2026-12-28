import fsSync from "node:fs";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import fg from "fast-glob";
import { parse, visitorKeys } from "oxc-parser";
import { packageName, normalizeModuleFederation } from "./normalize.js";
import { readCanonicalModuleFederationConfig } from "./canonical-config.js";
import { describeFederationInstances, federationInstanceRefs } from "./federation-instance.js";
import { isDeepImportSpecifier } from "./shared-policy.js";
import type {
  ArtifactKind,
  ArtifactManifest,
  ManifestRemoteEntry,
  ArtifactRecord,
  ArtifactStats,
  ArtifactFacts,
  BuildRecord,
  BuildOutputInput,
  ImportDepth,
  ImportEvidenceSource,
  ImportSourceScope,
  ImportFacts,
  FederationInstanceFacts,
  OutputPublicPathKind,
  ProjectFacts,
  ResolvedDoctorOptions,
  NormalizedMFConfig,
  RuntimePluginContractFinding,
  UnresolvedDynamicApi,
  UnresolvedDynamicImport,
} from "./types.js";
import { analyzeLocalRuntimePlugin } from "./runtime-plugin-contract.js";
import { compareCodePoint, normalizePath, relativePath, stableStringify } from "./utils.js";
import { detectViteLifecycle } from "./vite-lifecycle.js";
import { AnalysisBudgetTracker } from "./analysis-budgets.js";
import { mapBounded } from "./async-map.js";
import {
  analysisCacheKey,
  contentDigest,
  createAnalysisCacheIdentity,
  type AnalysisContentCache,
} from "./analysis-cache.js";

interface PackageJson {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

function safeConfigSpecifier(root: string, value: string): string {
  const normalized = normalizePath(value);
  const marker = "/node_modules/";
  const dependencyIndex = normalized.lastIndexOf(marker);
  if (dependencyIndex >= 0) return normalized.slice(dependencyIndex + marker.length);
  if (!path.isAbsolute(value)) return value;
  const relative = relativePath(root, value);
  return relative.startsWith("[external]/") ? relative : `./${relative}`;
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

async function readPackage(root: string): Promise<PackageJson> {
  try {
    return (await readJson(path.join(root, "package.json"))) as PackageJson;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return {};
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}

export async function installedVersions(
  root: string,
  dependencies: Record<string, string>,
): Promise<Record<string, string>> {
  const installed: Record<string, string> = {};
  const resolver = createRequire(path.join(root, "package.json"));
  for (const name of Object.keys(dependencies).sort(compareCodePoint)) {
    try {
      const entry = resolver.resolve(name, { paths: [root] });
      const packageFile = await findPackageFile(entry, root);
      const value = (await readJson(packageFile)) as { version?: string };
      if (value.version) installed[name] = value.version;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (
        code === "MODULE_NOT_FOUND" ||
        code === "ERR_PACKAGE_PATH_NOT_EXPORTED" ||
        code === "ENOENT" ||
        error instanceof SyntaxError
      )
        continue;
      throw error;
    }
  }
  return installed;
}

async function findPackageFile(entry: string, root: string): Promise<string> {
  let current = path.resolve(entry);
  const boundary = path.parse(path.resolve(root)).root;
  while (current !== boundary) {
    if (path.basename(current) === "node_modules") {
      current = path.dirname(current);
      continue;
    }
    const candidate = path.join(current, "package.json");
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      current = path.dirname(current);
    }
  }
  throw new Error(`Unable to find package.json for ${entry}`);
}

/**
 * Read UTF-8 after skip-before-read reserved a follow-`stat` size.
 * Uses the reserved byte count instead of `readFile`'s extra fstat.
 * If the file grew, the remainder is read and the caller extra-reserves.
 *
 * Synchronous on purpose: these are many small local files, and the promise
 * API costs roughly ten times the read itself in event-loop round trips.
 */
function readUtf8AfterStatSize(
  absolutePath: string,
  reservedBytes: number,
): { source: string; bytes: number } | undefined {
  let descriptor: number | undefined;
  try {
    descriptor = fsSync.openSync(absolutePath, "r");
    const firstSize = reservedBytes + 1;
    const first = Buffer.allocUnsafe(firstSize);
    const bytesRead = fsSync.readSync(descriptor, first, 0, firstSize, 0);
    let buffer: Buffer;
    if (bytesRead < firstSize) {
      buffer = first.subarray(0, bytesRead);
    } else {
      const chunks = [first];
      let total = bytesRead;
      const block = Buffer.allocUnsafe(64 * 1024);
      while (true) {
        const next = fsSync.readSync(descriptor, block, 0, block.length, total);
        if (next <= 0) break;
        chunks.push(Buffer.from(block.subarray(0, next)));
        total += next;
      }
      buffer = Buffer.concat(chunks, total);
    }
    const source = buffer.toString("utf8");
    return { source, bytes: Buffer.byteLength(source, "utf8") };
  } catch {
    return undefined;
  } finally {
    if (descriptor !== undefined) {
      try {
        fsSync.closeSync(descriptor);
      } catch {
        // The bytes were already read; a failed close does not change the evidence.
      }
    }
  }
}

interface RawImportScan {
  sourceFiles: string[];
  /**
   * Relative path → source text from this scan's successful reads.
   * Stays in memory for rule evaluation; never persisted on ProjectFacts.
   */
  sourceTexts?: Record<string, string>;
  /** Specifier → whether any reference was dynamic (import()/require/runtime API). */
  specifierDynamic: Map<string, boolean>;
  /**
   * Specifiers observed only via `export … from` (re-exports).
   * Counted in `local-graph` depth; ignored in `direct` depth.
   */
  reexportOnly: Set<string>;
  /** Specifier → files that reference it (any kind). */
  specifierFiles: Map<string, Set<string>>;
  /** Specifiers that come from loadRemote / registerRemotes (always remotes, not packages). */
  remoteSpecifiers: Set<string>;
  unresolvedDynamic: UnresolvedDynamicImport[];
  sourceReadFailures: string[];
  budget?: import("./analysis-budgets.js").AnalysisBudgetReport;
}

interface SourceScanSnapshot {
  specifierDynamic: Array<[string, boolean]>;
  reexportOnly: string[];
  specifierFiles: Array<[string, string[]]>;
  remoteSpecifiers: string[];
  unresolvedDynamic: UnresolvedDynamicImport[];
}

function emptyImportScan(): RawImportScan {
  return {
    sourceFiles: [],
    specifierDynamic: new Map(),
    reexportOnly: new Set(),
    specifierFiles: new Map(),
    remoteSpecifiers: new Set(),
    unresolvedDynamic: [],
    sourceReadFailures: [],
  };
}

function snapshotImportScan(scan: RawImportScan): SourceScanSnapshot {
  return {
    specifierDynamic: [...scan.specifierDynamic.entries()].sort(([a], [b]) =>
      compareCodePoint(a, b),
    ),
    reexportOnly: [...scan.reexportOnly].sort(compareCodePoint),
    specifierFiles: [...scan.specifierFiles.entries()]
      .sort(([a], [b]) => compareCodePoint(a, b))
      .map(([specifier, files]) => [specifier, [...files].sort(compareCodePoint)]),
    remoteSpecifiers: [...scan.remoteSpecifiers].sort(compareCodePoint),
    unresolvedDynamic: scan.unresolvedDynamic
      .slice()
      .sort((a, b) => compareCodePoint(`${a.file}:${a.api}`, `${b.file}:${b.api}`)),
  };
}

function scanFromSnapshot(file: string, snapshot: SourceScanSnapshot): RawImportScan {
  return {
    sourceFiles: [file],
    specifierDynamic: new Map(snapshot.specifierDynamic),
    reexportOnly: new Set(snapshot.reexportOnly),
    specifierFiles: new Map(
      snapshot.specifierFiles.map(([specifier, files]) => [specifier, new Set(files)] as const),
    ),
    remoteSpecifiers: new Set(snapshot.remoteSpecifiers),
    unresolvedDynamic: snapshot.unresolvedDynamic.map((item) => ({ ...item, file })),
    sourceReadFailures: [],
  };
}

function mergeImportScan(target: RawImportScan, source: RawImportScan): void {
  for (const [specifier, dynamic] of source.specifierDynamic) {
    const files = source.specifierFiles.get(specifier) ?? new Set<string>();
    for (const file of files) recordSpecifier(target, specifier, dynamic, file, "import");
    if (source.reexportOnly.has(specifier)) target.reexportOnly.add(specifier);
  }
  for (const remote of source.remoteSpecifiers) target.remoteSpecifiers.add(remote);
  target.unresolvedDynamic.push(...source.unresolvedDynamic);
  target.sourceReadFailures.push(...source.sourceReadFailures);
}

const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_AST_NODES = 100_000;

type AstNode = {
  type?: string;
  [key: string]: unknown;
};

function parserLanguage(file: string): "js" | "jsx" | "ts" | "tsx" | "dts" {
  const normalized = file.toLowerCase();
  if (
    normalized.endsWith(".d.ts") ||
    normalized.endsWith(".d.mts") ||
    normalized.endsWith(".d.cts")
  )
    return "dts";
  if (normalized.endsWith(".tsx")) return "tsx";
  if (normalized.endsWith(".jsx")) return "jsx";
  if (normalized.endsWith(".ts") || normalized.endsWith(".mts") || normalized.endsWith(".cts"))
    return "ts";
  return "js";
}

function literalString(node: unknown): string | undefined {
  if (!node || typeof node !== "object") return undefined;
  const value = (node as { type?: string; value?: unknown }).value;
  return (node as { type?: string }).type === "Literal" && typeof value === "string"
    ? value
    : undefined;
}

function identifierName(node: unknown): string | undefined {
  if (!node || typeof node !== "object") return undefined;
  const value = node as { type?: string; name?: unknown };
  return value.type === "Identifier" && typeof value.name === "string" ? value.name : undefined;
}

function propertyName(node: unknown): string | undefined {
  if (!node || typeof node !== "object") return undefined;
  const value = node as { computed?: unknown; key?: unknown };
  if (value.computed) return literalString(value.key);
  return identifierName(value.key) ?? literalString(value.key);
}

type FederationRuntimeApi = Exclude<UnresolvedDynamicApi, "import">;

const FEDERATION_RUNTIME_APIS = new Set<FederationRuntimeApi>([
  "loadRemote",
  "loadShare",
  "loadShareSync",
  "registerRemotes",
]);

/** Runtime entry points that publicly expose the federation runtime API. */
function isFederationRuntimeModule(specifier: string): boolean {
  return (
    specifier === "@module-federation/runtime" ||
    specifier.startsWith("@module-federation/runtime/") ||
    specifier === "@module-federation/runtime-tools" ||
    specifier === "@module-federation/runtime-tools/runtime"
  );
}

type Binding =
  | { kind: "local" }
  | { kind: "runtime-api"; api: FederationRuntimeApi }
  | { kind: "runtime-namespace" }
  | { kind: "ambient-runtime-api"; api: FederationRuntimeApi };

const LOCAL_BINDING: Binding = { kind: "local" };

interface BindingScope {
  parent: BindingScope | undefined;
  functionScope: BindingScope;
  bindings: Map<string, Binding>;
}

interface BindingRegistrationContext {
  file: string;
  fileIsDeclaration: boolean;
  scan: RawImportScan;
}

interface StaticImportAnalysisEntry {
  importName: { kind?: string; name?: string | null };
  localName: { value: string };
  isType: boolean;
}

interface StaticImportAnalysis {
  moduleRequest: { value: string };
  entries: StaticImportAnalysisEntry[];
}

interface StaticExportAnalysisEntry {
  moduleRequest: { value: string } | null;
  isType: boolean;
}

interface StaticExportAnalysis {
  entries: StaticExportAnalysisEntry[];
}

interface ModuleAnalysis {
  staticImports: StaticImportAnalysis[];
  staticExports: StaticExportAnalysis[];
}

function createBindingScope(parent?: BindingScope, functionBoundary = false): BindingScope {
  const scope = {
    parent,
    functionScope: undefined as unknown as BindingScope,
    bindings: new Map<string, Binding>(),
  };
  scope.functionScope = functionBoundary || !parent ? scope : parent.functionScope;
  return scope;
}

function declareBinding(scope: BindingScope, name: string | undefined, binding: Binding): void {
  if (!name) return;
  const existing = scope.bindings.get(name);
  if (!existing || binding.kind === "local") scope.bindings.set(name, binding);
}

function bindKnownBinding(scope: BindingScope, name: string | undefined, binding: Binding): void {
  if (name) scope.bindings.set(name, binding);
}

function federationRuntimeApi(name: string | undefined): FederationRuntimeApi | undefined {
  return name && FEDERATION_RUNTIME_APIS.has(name as FederationRuntimeApi)
    ? (name as FederationRuntimeApi)
    : undefined;
}

function declarePattern(node: unknown, scope: BindingScope): void {
  if (!node || typeof node !== "object") return;
  const value = node as AstNode;
  switch (value.type) {
    case "Identifier":
      declareBinding(scope, identifierName(value), LOCAL_BINDING);
      return;
    case "RestElement":
      declarePattern(value.argument, scope);
      return;
    case "AssignmentPattern":
      declarePattern(value.left, scope);
      return;
    case "ArrayPattern":
      for (const element of Array.isArray(value.elements) ? value.elements : [])
        declarePattern(element, scope);
      return;
    case "ObjectPattern":
      for (const property of Array.isArray(value.properties) ? value.properties : []) {
        if (!property || typeof property !== "object") continue;
        const item = property as AstNode;
        if (item.type === "RestElement") declarePattern(item.argument, scope);
        else if (item.type === "Property" || item.type === "ObjectProperty")
          declarePattern(item.value, scope);
      }
      return;
    case "TSParameterProperty":
      declarePattern(value.parameter, scope);
      return;
    default:
      return;
  }
}

function declareAmbientPattern(node: unknown, scope: BindingScope): void {
  if (!node || typeof node !== "object") return;
  const value = node as AstNode;
  switch (value.type) {
    case "Identifier": {
      const name = identifierName(value);
      const api = federationRuntimeApi(name);
      declareBinding(scope, name, api ? { kind: "ambient-runtime-api", api } : LOCAL_BINDING);
      return;
    }
    case "RestElement":
      declareAmbientPattern(value.argument, scope);
      return;
    case "AssignmentPattern":
      declareAmbientPattern(value.left, scope);
      return;
    case "ArrayPattern":
      for (const element of Array.isArray(value.elements) ? value.elements : [])
        declareAmbientPattern(element, scope);
      return;
    case "ObjectPattern":
      for (const property of Array.isArray(value.properties) ? value.properties : []) {
        if (!property || typeof property !== "object") continue;
        const item = property as AstNode;
        if (item.type === "RestElement") declareAmbientPattern(item.argument, scope);
        else if (item.type === "Property" || item.type === "ObjectProperty")
          declareAmbientPattern(item.value, scope);
      }
      return;
    case "TSParameterProperty":
      declareAmbientPattern(value.parameter, scope);
      return;
    default:
      return;
  }
}

function declarationNode(node: AstNode): AstNode | undefined {
  if (node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration") {
    return node.declaration && typeof node.declaration === "object"
      ? (node.declaration as AstNode)
      : undefined;
  }
  return node;
}

function bindingIdentifierName(node: unknown): string | undefined {
  if (!node || typeof node !== "object") return undefined;
  const value = node as AstNode;
  if (value.type === "Identifier") return identifierName(value);
  if (value.type === "AssignmentPattern") return bindingIdentifierName(value.left);
  if (value.type === "TSParameterProperty") return bindingIdentifierName(value.parameter);
  return undefined;
}

function requireSpecifier(
  node: unknown,
  lexicalScope: BindingScope,
  fileIsDeclaration: boolean,
): string | undefined {
  if (fileIsDeclaration || !node || typeof node !== "object") return undefined;
  const value = node as AstNode;
  if (value.type !== "CallExpression" || identifierName(value.callee) !== "require")
    return undefined;
  if (lookupBinding(lexicalScope, "require")) return undefined;
  const args = Array.isArray(value.arguments) ? value.arguments : [];
  return literalString(args[0]);
}

function bindRuntimeRequirePattern(node: unknown, specifier: string, scope: BindingScope): void {
  if (!isFederationRuntimeModule(specifier) || !node || typeof node !== "object") return;
  const value = node as AstNode;
  if (value.type === "Identifier") {
    bindKnownBinding(scope, identifierName(value), { kind: "runtime-namespace" });
    return;
  }
  if (value.type !== "ObjectPattern") return;
  for (const property of Array.isArray(value.properties) ? value.properties : []) {
    if (!property || typeof property !== "object") continue;
    const item = property as AstNode;
    const api = federationRuntimeApi(propertyName(item));
    const local = bindingIdentifierName(item.type === "RestElement" ? undefined : item.value);
    if (api && local) bindKnownBinding(scope, local, { kind: "runtime-api", api });
  }
}

function registerRequireBinding(
  declaration: AstNode,
  lexicalScope: BindingScope,
  targetScope: BindingScope,
  context: BindingRegistrationContext,
): void {
  const specifier = requireSpecifier(declaration.init, lexicalScope, context.fileIsDeclaration);
  if (!specifier) return;
  recordSpecifier(context.scan, specifier, false, context.file, "import");
  bindRuntimeRequirePattern(declaration.id, specifier, targetScope);
}

function declareStatementBinding(node: unknown, scope: BindingScope): void {
  if (!node || typeof node !== "object") return;
  const value = declarationNode(node as AstNode);
  if (!value) return;

  switch (value.type) {
    case "VariableDeclaration": {
      const target = value.kind === "var" ? scope.functionScope : scope;
      for (const declaration of Array.isArray(value.declarations) ? value.declarations : []) {
        if (!declaration || typeof declaration !== "object") continue;
        const item = declaration as AstNode;
        if (value.declare === true) declareAmbientPattern(item.id, target);
        else declarePattern(item.id, target);
      }
      return;
    }
    case "FunctionDeclaration":
    case "ClassDeclaration":
      declareBinding(scope, identifierName(value.id), LOCAL_BINDING);
      return;
    case "TSDeclareFunction":
      {
        const name = identifierName(value.id);
        const api = federationRuntimeApi(name);
        declareBinding(
          scope,
          name,
          api && value.declare === true ? { kind: "ambient-runtime-api", api } : LOCAL_BINDING,
        );
      }
      return;
    case "TSEnumDeclaration":
      declareBinding(scope, identifierName(value.id), LOCAL_BINDING);
      return;
    case "TSModuleDeclaration":
      if (value.declare !== true) declareBinding(scope, identifierName(value.id), LOCAL_BINDING);
      return;
    case "TSImportEqualsDeclaration":
      if (value.importKind !== "type")
        declareBinding(scope, identifierName(value.id), LOCAL_BINDING);
      return;
    default:
      return;
  }
}

function declareStatementBindings(statements: unknown, scope: BindingScope): void {
  if (!Array.isArray(statements)) return;
  for (const statement of statements) declareStatementBinding(statement, scope);
}

function isFunctionNode(type: string | undefined): boolean {
  return (
    type === "FunctionDeclaration" ||
    type === "FunctionExpression" ||
    type === "ArrowFunctionExpression"
  );
}

function isClassNode(type: string | undefined): boolean {
  return type === "ClassDeclaration" || type === "ClassExpression";
}

/** Predeclare `var` bindings, whose function scope can span nested blocks. */
function collectVarBindings(node: unknown, scope: BindingScope): void {
  let count = 0;
  const visit = (candidate: unknown): void => {
    if (Array.isArray(candidate)) {
      for (const item of candidate) visit(item);
      return;
    }
    if (!candidate || typeof candidate !== "object") return;
    const value = candidate as AstNode;
    if (typeof value.type !== "string") return;
    if (
      isFunctionNode(value.type) ||
      isClassNode(value.type) ||
      value.type === "StaticBlock" ||
      value.type === "TSModuleBlock"
    )
      return;
    count += 1;
    if (count > MAX_AST_NODES) throw new Error("AST node limit exceeded");
    if (value.type === "VariableDeclaration" && value.kind === "var") {
      for (const declaration of Array.isArray(value.declarations) ? value.declarations : []) {
        if (!declaration || typeof declaration !== "object") continue;
        const item = declaration as AstNode;
        if (value.declare === true) declareAmbientPattern(item.id, scope.functionScope);
        else declarePattern(item.id, scope.functionScope);
      }
    }
    for (const key of visitorKeys[value.type] ?? []) {
      const child = value[key];
      if (Array.isArray(child)) for (const item of child) visit(item);
      else visit(child);
    }
  };
  visit(node);
}

function lookupBinding(scope: BindingScope, name: string): Binding | undefined {
  for (let current: BindingScope | undefined = scope; current; current = current.parent) {
    const binding = current.bindings.get(name);
    if (binding) return binding;
  }
  return undefined;
}

function memberPropertyName(node: AstNode): string | undefined {
  const property = node.property;
  return node.computed ? literalString(property) : identifierName(property);
}

interface FederationRuntimeCall {
  api: FederationRuntimeApi;
  unresolved: boolean;
}

function federationRuntimeCallForCallee(
  callee: unknown,
  scope: BindingScope,
): FederationRuntimeCall | undefined {
  if (!callee || typeof callee !== "object") return undefined;
  const value = callee as AstNode;
  const name = identifierName(value);
  if (name) {
    const binding = lookupBinding(scope, name);
    if (binding?.kind === "runtime-api") return { api: binding.api, unresolved: false };
    if (binding?.kind === "ambient-runtime-api") return { api: binding.api, unresolved: true };
    return undefined;
  }
  if (value.type !== "MemberExpression") return undefined;
  const objectName = identifierName(value.object);
  if (!objectName) return undefined;
  const binding = lookupBinding(scope, objectName);
  if (binding?.kind !== "runtime-namespace") return undefined;
  const property = memberPropertyName(value);
  const api = federationRuntimeApi(property);
  return api ? { api, unresolved: false } : undefined;
}

/** Walk the parsed AST with enough lexical scope to resolve imported runtime bindings. */
function walkBoundedBindings(
  program: AstNode,
  root: BindingScope,
  context: BindingRegistrationContext,
  visit: (node: AstNode, scope: BindingScope) => void,
): void {
  let count = 0;
  const walkChildren = (node: AstNode, scope: BindingScope): void => {
    for (const key of visitorKeys[node.type ?? ""] ?? []) {
      const child = node[key];
      if (Array.isArray(child)) for (const item of child) walk(item, scope);
      else walk(child, scope);
    }
  };
  const walk = (candidate: unknown, scope: BindingScope): void => {
    if (!candidate || typeof candidate !== "object") return;
    const node = candidate as AstNode;
    if (typeof node.type !== "string") return;
    count += 1;
    if (count > MAX_AST_NODES) throw new Error("AST node limit exceeded");

    if (node.type === "VariableDeclaration") {
      const target = node.kind === "var" ? scope.functionScope : scope;
      for (const declaration of Array.isArray(node.declarations) ? node.declarations : []) {
        if (!declaration || typeof declaration !== "object") continue;
        registerRequireBinding(declaration as AstNode, scope, target, context);
      }
    }

    if (isFunctionNode(node.type)) {
      visit(node, scope);
      const functionScope = createBindingScope(scope, true);
      declareBinding(functionScope, identifierName(node.id), LOCAL_BINDING);
      const parameterScope = createBindingScope(scope);
      declareBinding(parameterScope, identifierName(node.id), LOCAL_BINDING);
      for (const parameter of Array.isArray(node.params) ? node.params : [])
        declarePattern(parameter, functionScope);
      for (const parameter of Array.isArray(node.params) ? node.params : [])
        declarePattern(parameter, parameterScope);
      collectVarBindings(node.body, functionScope);
      for (const key of visitorKeys[node.type] ?? []) {
        const child = node[key];
        const childScope = key === "params" ? parameterScope : functionScope;
        if (Array.isArray(child)) for (const item of child) walk(item, childScope);
        else walk(child, childScope);
      }
      return;
    }

    if (isClassNode(node.type)) {
      const classScope = createBindingScope(scope);
      declareBinding(classScope, identifierName(node.id), LOCAL_BINDING);
      visit(node, classScope);
      walkChildren(node, classScope);
      return;
    }

    if (
      node.type === "BlockStatement" ||
      node.type === "StaticBlock" ||
      node.type === "TSModuleBlock"
    ) {
      const functionBoundary = node.type === "StaticBlock" || node.type === "TSModuleBlock";
      const blockScope = createBindingScope(scope, functionBoundary);
      declareStatementBindings(node.body, blockScope);
      if (functionBoundary) collectVarBindings(node.body, blockScope);
      visit(node, blockScope);
      walkChildren(node, blockScope);
      return;
    }

    if (
      node.type === "ForStatement" ||
      node.type === "ForInStatement" ||
      node.type === "ForOfStatement"
    ) {
      const loopScope = createBindingScope(scope);
      const left = node.type === "ForStatement" ? node.init : node.left;
      if (left && typeof left === "object" && (left as AstNode).type === "VariableDeclaration") {
        declareStatementBinding(left, loopScope);
      }
      visit(node, loopScope);
      walkChildren(node, loopScope);
      return;
    }

    if (node.type === "SwitchStatement") {
      const switchScope = createBindingScope(scope);
      const cases = Array.isArray(node.cases) ? node.cases : [];
      for (const item of cases) {
        if (!item || typeof item !== "object") continue;
        declareStatementBindings((item as AstNode).consequent, switchScope);
      }
      visit(node, scope);
      walk(node.discriminant, scope);
      for (const item of cases) walk(item, switchScope);
      return;
    }

    if (node.type === "CatchClause") {
      const catchScope = createBindingScope(scope);
      declarePattern(node.param, catchScope);
      visit(node, catchScope);
      walkChildren(node, catchScope);
      return;
    }

    visit(node, scope);
    walkChildren(node, scope);
  };
  walk(program, root);
}

function registerStaticImportBindings(
  item: StaticImportAnalysis,
  fileIsDeclaration: boolean,
  root: BindingScope,
): void {
  if (fileIsDeclaration) return;
  const specifier = item.moduleRequest.value;
  for (const entry of item.entries) {
    const local = entry.localName.value;
    if (entry.isType) {
      declareBinding(root, local, LOCAL_BINDING);
      continue;
    }
    if (isFederationRuntimeModule(specifier)) {
      if (entry.importName.kind === "NamespaceObject") {
        bindKnownBinding(root, local, { kind: "runtime-namespace" });
        continue;
      }
      const api =
        entry.importName.kind === "Name"
          ? federationRuntimeApi(entry.importName.name ?? undefined)
          : undefined;
      if (api) {
        bindKnownBinding(root, local, { kind: "runtime-api", api });
        continue;
      }
    }
    declareBinding(root, local, LOCAL_BINDING);
  }
}

function recordStaticModuleEvidence(
  module: ModuleAnalysis,
  file: string,
  fileIsDeclaration: boolean,
  scan: RawImportScan,
  root: BindingScope,
): void {
  for (const item of module.staticImports) {
    const specifier = item.moduleRequest.value;
    const hasRuntimeEntry =
      !fileIsDeclaration &&
      (item.entries.length === 0 || item.entries.some((entry) => !entry.isType));
    // Keep the established dependency evidence for ordinary type imports. A type-only
    // federation runtime import does not prove that the runtime package is loaded.
    if (hasRuntimeEntry || !isFederationRuntimeModule(specifier))
      recordSpecifier(scan, specifier, false, file, "import");
    registerStaticImportBindings(item, fileIsDeclaration, root);
  }

  for (const item of module.staticExports) {
    for (const entry of item.entries) {
      const specifier = entry.moduleRequest?.value;
      if (!specifier) continue;
      const hasRuntimeEntry = !fileIsDeclaration && !entry.isType;
      if (hasRuntimeEntry || !isFederationRuntimeModule(specifier))
        recordSpecifier(scan, specifier, false, file, "reexport");
    }
  }
}

function recordSpecifier(
  scan: RawImportScan,
  specifier: string,
  dynamic: boolean,
  file: string,
  kind: "import" | "reexport",
): void {
  const hadNonReexport = scan.specifierDynamic.has(specifier) && !scan.reexportOnly.has(specifier);
  scan.specifierDynamic.set(specifier, Boolean(scan.specifierDynamic.get(specifier)) || dynamic);
  let files = scan.specifierFiles.get(specifier);
  if (!files) {
    files = new Set();
    scan.specifierFiles.set(specifier, files);
  }
  files.add(file);
  if (kind === "import") scan.reexportOnly.delete(specifier);
  else if (!hadNonReexport) scan.reexportOnly.add(specifier);
}

/**
 * Below this length a file cannot reach `MAX_AST_NODES`, so skipping the AST
 * walk cannot hide a node-limit failure (the densest syntax measured is 1.5 nodes per char).
 */
const MAX_FAST_PATH_CHARS = 40_000;
/**
 * Text that can make the AST walk record more than the parser's module record:
 * `require()` bindings and federation runtime calls. `\u` covers escaped
 * identifiers. False positives only cost the slower walk.
 */
const NEEDS_AST_WALK = /\brequire\b|loadRemote|loadShare|registerRemotes|\\u/;
/** A dynamic import argument that is exactly one plain string literal. */
const PLAIN_STRING_LITERAL = /^(["'])([^"'\\\r\n]+)\1$/;

/**
 * Literal dynamic import specifiers when the module record alone proves what the
 * AST walk would record, or undefined when the file needs the walk.
 */
function dynamicImportsWithoutAst(
  source: string,
  module: { dynamicImports: Array<{ moduleRequest: { start: number; end: number } }> },
): string[] | undefined {
  if (source.length > MAX_FAST_PATH_CHARS || NEEDS_AST_WALK.test(source)) return undefined;
  const specifiers: string[] = [];
  for (const { moduleRequest } of module.dynamicImports) {
    const literal = PLAIN_STRING_LITERAL.exec(
      source.slice(moduleRequest.start, moduleRequest.end),
    )?.[2];
    if (literal === undefined) return undefined;
    specifiers.push(literal);
  }
  return specifiers;
}

async function scanSourceImports(
  source: string,
  file: string,
  scan: RawImportScan,
): Promise<boolean> {
  const unresolved = (api: UnresolvedDynamicApi): void => {
    scan.unresolvedDynamic.push({ api, file });
  };

  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) {
    unresolved("import");
    return false;
  }

  try {
    // Parses off-thread; `program` is only deserialized when it is read below.
    const parsed = await parse(file, source, {
      lang: parserLanguage(file),
      sourceType: "unambiguous",
    });
    if (parsed.errors.length > 0) {
      unresolved("import");
      return false;
    }

    const fileIsDeclaration = parserLanguage(file) === "dts";
    const root = createBindingScope();
    const context: BindingRegistrationContext = { file, fileIsDeclaration, scan };
    recordStaticModuleEvidence(
      parsed.module as unknown as ModuleAnalysis,
      file,
      fileIsDeclaration,
      scan,
      root,
    );
    const dynamicSpecifiers = dynamicImportsWithoutAst(source, parsed.module);
    if (dynamicSpecifiers) {
      for (const specifier of dynamicSpecifiers)
        recordSpecifier(scan, specifier, true, file, "import");
      return true;
    }
    declareStatementBindings((parsed.program as unknown as AstNode).body, root);
    collectVarBindings(parsed.program, root);

    walkBoundedBindings(parsed.program as unknown as AstNode, root, context, (node, scope) => {
      if (node.type === "ImportExpression") {
        const specifier = literalString(node.source);
        if (specifier) recordSpecifier(scan, specifier, true, file, "import");
        else unresolved("import");
        return;
      }
      if (node.type !== "CallExpression") return;
      const runtimeCall = federationRuntimeCallForCallee(node.callee, scope);
      if (!runtimeCall) return;
      if (runtimeCall.unresolved) {
        unresolved(runtimeCall.api);
        return;
      }
      const api = runtimeCall.api;
      const args = Array.isArray(node.arguments) ? node.arguments : [];
      const specifier = literalString(args[0]);
      if (api === "registerRemotes") {
        let foundName = false;
        const first = args[0] as AstNode | undefined;
        const entries =
          first?.type === "ArrayExpression" && Array.isArray(first.elements) ? first.elements : [];
        for (const entry of entries) {
          if (!entry || typeof entry !== "object" || (entry as AstNode).type !== "ObjectExpression")
            continue;
          const rawProperties = (entry as AstNode).properties;
          const properties: unknown[] = Array.isArray(rawProperties) ? rawProperties : [];
          for (const property of properties) {
            if (!property || typeof property !== "object") continue;
            const item = property as AstNode;
            const name = propertyName(item);
            if ((name === "name" || name === "alias") && literalString(item.value)) {
              const remote = literalString(item.value)!;
              foundName = true;
              recordSpecifier(scan, remote, true, file, "import");
              scan.remoteSpecifiers.add(remote);
            }
          }
        }
        if (!foundName) unresolved(api);
        return;
      }
      if (!specifier) {
        unresolved(api);
        return;
      }
      recordSpecifier(scan, specifier, true, file, "import");
      if (api === "loadRemote") scan.remoteSpecifiers.add(specifier);
    });
    return true;
  } catch {
    // A bounded parser failure is incomplete evidence, never a confident import result.
    unresolved("import");
    return false;
  }
}

async function scanProjectImports(
  options: ResolvedDoctorOptions,
  tracker: AnalysisBudgetTracker,
): Promise<RawImportScan> {
  const files = (
    await fg(options.include, {
      cwd: options.root,
      ignore: options.exclude,
      onlyFiles: true,
      followSymbolicLinks: false,
    })
  ).map(normalizePath);
  const scan: RawImportScan = {
    sourceFiles: files.sort(),
    specifierDynamic: new Map(),
    reexportOnly: new Set(),
    specifierFiles: new Map(),
    remoteSpecifiers: new Set(),
    unresolvedDynamic: [],
    sourceReadFailures: [],
  };
  const selected: Array<{ file: string; reservedBytes: number }> = [];
  for (const file of scan.sourceFiles) {
    let size = 0;
    try {
      size = fsSync.statSync(path.join(options.root, file)).size;
    } catch {
      // The read below reports a file that disappeared after the glob.
    }
    // Skip-before-read: reserve from follow-stat size so oversized files are
    // never opened. `readUtf8AfterStatSize` then avoids `readFile`'s extra fstat.
    if (!tracker.reserve({ files: 1, sourceBytes: size })) continue;
    selected.push({ file, reservedBytes: size });
  }
  scan.sourceFiles = selected.map(({ file }) => file);
  const identity = createAnalysisCacheIdentity(options);
  const contents = selected.map(({ file, reservedBytes }) => {
    if (!tracker.checkWallTime()) return { kind: "skipped" as const };
    const read = readUtf8AfterStatSize(path.join(options.root, file), reservedBytes);
    if (read === undefined) return { kind: "read-failed" as const };
    return { kind: "read" as const, source: read.source, bytes: read.bytes };
  });
  const parseable: Array<{ file: string; source: string; key: string }> = [];
  for (const [index, selectedFile] of selected.entries()) {
    const input = contents[index];
    if (input?.kind === "read-failed") {
      // A file can disappear between glob/stat and read. Keep that loss
      // explicit without aborting the other deterministic workers.
      scan.sourceReadFailures.push(selectedFile.file);
      continue;
    }
    if (input?.kind === "skipped") {
      // The file was never read, so it provides no import-shape evidence.
      continue;
    }
    if (!input) continue;
    if (
      input.bytes > selectedFile.reservedBytes &&
      !tracker.reserve({ sourceBytes: input.bytes - selectedFile.reservedBytes })
    ) {
      continue;
    }
    if (!tracker.checkWallTime()) {
      continue;
    }
    parseable.push({
      file: selectedFile.file,
      source: input.source,
      // The digest only matters for reuse; `file` is already unique within one scan.
      key: options.analysisCache
        ? analysisCacheKey("source", selectedFile.file, contentDigest(input.source), identity)
        : selectedFile.file,
    });
  }
  const cached = new Map<string, RawImportScan>();
  const misses: Array<{ file: string; source: string; key: string }> = [];
  for (const item of parseable) {
    const value = options.analysisCache?.get<SourceScanSnapshot>(item.key);
    if (value) cached.set(item.key, scanFromSnapshot(item.file, value));
    else misses.push(item);
  }
  const parsedMisses = await mapBounded(misses, async ({ file, source, key }) => {
    const local = emptyImportScan();
    const complete = await scanSourceImports(source, file, local);
    return { file, key, scan: local, complete, bytes: Buffer.byteLength(source, "utf8") };
  });
  const parsedByKey = new Map(parsedMisses.map((item) => [item.key, item] as const));
  const parsed = parseable.map((item) => {
    const hit = cached.get(item.key);
    if (hit) return { file: item.file, scan: hit };
    const miss = parsedByKey.get(item.key);
    if (!miss) return { file: item.file, scan: emptyImportScan() };
    if (miss.complete)
      options.analysisCache?.set(item.key, snapshotImportScan(miss.scan), miss.bytes);
    return { file: item.file, scan: miss.scan };
  });
  scan.sourceFiles = parsed.map(({ file }) => file);
  const sourceTexts: Record<string, string> = {};
  for (const item of parseable) sourceTexts[item.file] = item.source;
  scan.sourceTexts = sourceTexts;
  for (const item of parsed) mergeImportScan(scan, item.scan);
  scan.budget = tracker.report(scan.sourceReadFailures.length > 0 ? "unknown" : "complete");
  scan.unresolvedDynamic.sort(
    (a, b) => compareCodePoint(a.file, b.file) || compareCodePoint(a.api, b.api),
  );
  scan.sourceReadFailures = [...new Set(scan.sourceReadFailures)].sort(compareCodePoint);
  return scan;
}

function finalizeImports(input: {
  scan: RawImportScan;
  remoteAliases: Set<string>;
  manifestRemotes: string[];
  runtimePackages: string[];
  runtimeRemotes: string[];
  evidenceSources: Set<ImportEvidenceSource>;
  depth: ImportDepth;
}): ImportFacts {
  const packages = new Set<string>();
  const dynamicPackages = new Set<string>();
  const remotes = new Set<string>(input.manifestRemotes);
  const deepImports = new Set<string>();
  const deepImportFiles = new Map<string, Set<string>>();
  const includeReexports = input.depth === "local-graph";
  const specifiers = [...input.scan.specifierDynamic.keys()]
    .filter((specifier) => includeReexports || !input.scan.reexportOnly.has(specifier))
    .sort(compareCodePoint);

  for (const specifier of input.scan.remoteSpecifiers) {
    const name = packageName(specifier);
    remotes.add(name);
  }

  for (const specifier of specifiers) {
    if (input.scan.remoteSpecifiers.has(specifier)) continue;
    if (specifier.startsWith(".") || specifier.startsWith("/")) continue;
    const name = packageName(specifier);
    if (input.remoteAliases.has(name) || remotes.has(name)) {
      remotes.add(name);
      continue;
    }
    packages.add(name);
    if (input.scan.specifierDynamic.get(specifier)) dynamicPackages.add(name);
    if (isDeepImportSpecifier(specifier, name)) {
      deepImports.add(specifier);
      let files = deepImportFiles.get(name);
      if (!files) {
        files = new Set();
        deepImportFiles.set(name, files);
      }
      for (const file of input.scan.specifierFiles.get(specifier) ?? []) files.add(file);
    }
  }

  for (const name of input.runtimePackages) {
    packages.add(name);
    dynamicPackages.add(name);
  }
  for (const name of input.runtimeRemotes) remotes.add(name);

  for (const name of Array.from(packages)) {
    if (!input.remoteAliases.has(name)) continue;
    packages.delete(name);
    dynamicPackages.delete(name);
    remotes.add(name);
  }

  const unresolvedDynamic = [
    ...new Map(
      input.scan.unresolvedDynamic.map((item) => [`${item.api}:${item.file}`, item] as const),
    ).values(),
  ].sort((a, b) => compareCodePoint(a.file, b.file) || compareCodePoint(a.api, b.api));

  return {
    sourceFiles: [...input.scan.sourceFiles].sort(compareCodePoint),
    specifiers,
    packages: [...packages].sort(compareCodePoint),
    dynamicPackages: [...dynamicPackages].sort(compareCodePoint),
    remotes: [...remotes].sort(compareCodePoint),
    unresolvedDynamic,
    ...(input.scan.sourceReadFailures.length > 0
      ? { sourceReadFailures: [...new Set(input.scan.sourceReadFailures)].sort(compareCodePoint) }
      : {}),
    evidenceSources: [...input.evidenceSources].sort(compareCodePoint),
    depth: input.depth,
    deepImports: [...deepImports].sort(compareCodePoint),
    deepImportFiles: Object.fromEntries(
      [...deepImportFiles.entries()]
        .sort(([a], [b]) => compareCodePoint(a, b))
        .map(([pkg, files]) => [pkg, [...files].sort(compareCodePoint)] as const),
    ),
  };
}

async function runtimeTraceHints(
  runtimeTrace: string | undefined,
): Promise<{ packages: string[]; remotes: string[]; used: boolean }> {
  if (!runtimeTrace) return { packages: [], remotes: [], used: false };
  let RuntimeTraceErrorClass: (new (...args: never[]) => Error) | undefined;
  try {
    const runtimeTraceModule = await import("./runtime-trace.js");
    RuntimeTraceErrorClass = runtimeTraceModule.RuntimeTraceError;
    const reports = await runtimeTraceModule.loadRuntimeTraceFile(runtimeTrace);
    const packages = new Set<string>();
    const remotes = new Set<string>();
    for (const item of reports) {
      const shared = item.shared;
      const remote = item.remote;
      const sharedName = shared?.package;
      if (sharedName) {
        packages.add(sharedName);
      }
      if (typeof remote?.name === "string" && remote.name) {
        remotes.add(remote.name);
      }
      if (typeof remote?.alias === "string" && remote.alias) {
        remotes.add(remote.alias);
      }
    }
    return {
      packages: [...packages].sort(compareCodePoint),
      remotes: [...remotes].sort(compareCodePoint),
      used: reports.length > 0,
    };
  } catch (error) {
    // Opt-in runtimeTrace must use the same adapter as `mfdoctor runtime`.
    // A missing or unreadable trace stays a quiet miss; malformed JSON is the
    // current offline fallback until the incomplete-analysis path owns it.
    if (
      error instanceof SyntaxError ||
      (RuntimeTraceErrorClass !== undefined && error instanceof RuntimeTraceErrorClass) ||
      (error as NodeJS.ErrnoException).code === "ENOENT"
    )
      return { packages: [], remotes: [], used: false };
    throw error;
  }
}

function manifestFrom(value: unknown, file: string): ArtifactManifest {
  if (!value || typeof value !== "object")
    return { path: file, valid: false, exposes: [], shared: [], remotes: [] };
  const data = value as Record<string, unknown>;
  const rawExposes = Array.isArray(data.exposes) ? data.exposes : [];
  const assetStrings = (input: unknown): string[] => {
    if (typeof input === "string") return [input];
    if (Array.isArray(input)) return input.flatMap(assetStrings);
    if (input && typeof input === "object")
      return Object.values(input as Record<string, unknown>).flatMap(assetStrings);
    return [];
  };
  const exposes = rawExposes
    .map((item) => {
      const record = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const key = String(record.path ?? record.key ?? record.name ?? "");
      const assets = assetStrings(record.assets);
      return { key, assets: assets.sort(compareCodePoint) };
    })
    .filter((item) => item.key)
    .sort((a, b) => compareCodePoint(a.key, b.key));
  const rawShared = Array.isArray(data.shared) ? data.shared : [];
  const rawRemotes = Array.isArray(data.remotes) ? data.remotes : [];
  const manifest: NonNullable<ArtifactFacts["manifest"]> = {
    path: file,
    valid:
      !!data.metaData &&
      typeof data.metaData === "object" &&
      Array.isArray(data.exposes) &&
      Array.isArray(data.shared),
    exposes,
    shared: rawShared
      .map((item) => {
        const shared =
          item && typeof item === "object"
            ? (item as Record<string, unknown>)
            : ({ name: item } as Record<string, unknown>);
        const normalized: NonNullable<ArtifactFacts["manifest"]>["shared"][number] = {
          name: String(shared.name ?? ""),
          assets: assetStrings(shared.assets).sort(compareCodePoint),
        };
        if (typeof shared.version === "string") normalized.version = shared.version;
        if (typeof shared.requiredVersion === "string")
          normalized.requiredVersion = shared.requiredVersion;
        if (typeof shared.singleton === "boolean") normalized.singleton = shared.singleton;
        return normalized;
      })
      .filter((item) => item.name)
      .sort((a, b) => compareCodePoint(a.name, b.name)),
    remotes: [
      ...new Map(
        rawRemotes
          .map((item) => {
            const remote =
              item && typeof item === "object" ? (item as Record<string, unknown>) : {};
            const name = String(remote.federationContainerName ?? remote.name ?? "");
            const normalized: NonNullable<
              NonNullable<ArtifactFacts["manifest"]>["remotes"]
            >[number] = {
              name,
              shareScope:
                typeof remote.shareScope === "string"
                  ? [remote.shareScope]
                  : Array.isArray(remote.shareScope)
                    ? remote.shareScope.map(String).sort(compareCodePoint)
                    : ["default"],
            };
            if (typeof remote.alias === "string") normalized.alias = remote.alias;
            if (typeof remote.entry === "string") normalized.entry = remote.entry;
            if (typeof remote.version === "string") normalized.version = remote.version;
            return normalized;
          })
          .filter((item) => item.name)
          .map((item) => [`${item.name}\0${item.alias ?? ""}\0${item.entry ?? ""}`, item] as const),
      ).values(),
    ].sort((a, b) => compareCodePoint(a.name, b.name)),
  };
  const metadata =
    data.metaData && typeof data.metaData === "object"
      ? (data.metaData as Record<string, unknown>)
      : {};
  const publicPath = data.publicPath ?? data.public_path ?? metadata.publicPath;
  if (typeof publicPath === "string") manifest.publicPath = publicPath;
  if (typeof data.id === "string") manifest.id = data.id;
  if (typeof data.name === "string") manifest.name = data.name;
  if (typeof metadata.pluginVersion === "string") manifest.pluginVersion = metadata.pluginVersion;
  const buildInfo =
    metadata.buildInfo && typeof metadata.buildInfo === "object"
      ? (metadata.buildInfo as Record<string, unknown>)
      : {};
  if (typeof buildInfo.buildVersion === "string") manifest.buildVersion = buildInfo.buildVersion;
  const remoteEntry = parseManifestRemoteEntry(metadata.remoteEntry);
  if (remoteEntry) manifest.remoteEntry = remoteEntry;
  const ssrRemoteEntry = parseManifestRemoteEntry(metadata.ssrRemoteEntry);
  if (ssrRemoteEntry) manifest.ssrRemoteEntry = ssrRemoteEntry;
  const types =
    metadata.types && typeof metadata.types === "object"
      ? (metadata.types as Record<string, unknown>)
      : {};
  if (
    typeof types.path === "string" ||
    typeof types.zip === "string" ||
    typeof types.api === "string"
  )
    manifest.types = {
      ...(typeof types.path === "string" ? { path: types.path } : {}),
      ...(typeof types.zip === "string" ? { zip: types.zip } : {}),
      ...(typeof types.api === "string" ? { api: types.api } : {}),
    };
  return manifest;
}

function parseManifestRemoteEntry(value: unknown): ManifestRemoteEntry | undefined {
  if (!value || typeof value !== "object") return undefined;
  const entry = value as Record<string, unknown>;
  if (typeof entry.name !== "string") return undefined;
  return {
    name: entry.name,
    path: typeof entry.path === "string" ? entry.path : "",
    ...(typeof entry.type === "string" ? { type: entry.type } : {}),
  };
}

function detectFromManifest(
  artifact: ArtifactFacts["manifest"],
): ReturnType<typeof normalizeModuleFederation> {
  if (!artifact?.valid) return undefined;
  const remotes = Object.fromEntries(
    (artifact.remotes ?? [])
      .map((remote) => {
        const remoteName = remote.alias ?? remote.name;
        const entry = remote.entry ?? "";
        return [remoteName, entry] as const;
      })
      .filter(([remoteName, entry]) => remoteName && entry),
  );
  return normalizeModuleFederation(
    {
      ...((artifact.name ?? artifact.id) ? { name: artifact.name ?? artifact.id } : {}),
      shared: artifact.shared.map((item) => item.name).filter(Boolean),
      remotes,
    },
    { bundler: "unknown" },
  );
}

function addManifestRemoteEntryNames(
  names: Set<string>,
  entry: ManifestRemoteEntry | undefined,
): void {
  if (!entry?.name) return;
  names.add(entry.name);
  if (!entry.path) return;
  const joined = normalizePath(path.posix.join(entry.path, entry.name));
  if (joined && joined !== entry.name) names.add(joined);
}

function manifestAssetNames(manifest: NonNullable<ArtifactFacts["manifest"]>): string[] {
  const names = new Set<string>();
  addManifestRemoteEntryNames(names, manifest.remoteEntry);
  addManifestRemoteEntryNames(names, manifest.ssrRemoteEntry);
  for (const expose of manifest.exposes) for (const asset of expose.assets) names.add(asset);
  for (const shared of manifest.shared) for (const asset of shared.assets) names.add(asset);
  return [...names];
}

/** Resolve byte sizes for manifest and emitted assets via on-disk `fs.stat`. */
export async function attachAssetSizes(
  facts: ProjectFacts,
  root: string,
  outputRoots?: readonly string[],
): Promise<void> {
  const names = new Set<string>(facts.artifacts.emittedAssets);
  if (facts.artifacts.manifest?.valid)
    for (const name of manifestAssetNames(facts.artifacts.manifest)) names.add(name);
  if (names.size === 0) {
    delete facts.artifacts.assetSizes;
    return;
  }

  const manifestDir = facts.artifacts.manifest?.path
    ? path.dirname(path.join(root, facts.artifacts.manifest.path))
    : root;
  const rootAbsolute = path.resolve(root);
  const rootReal = await fs.realpath(rootAbsolute).catch(() => undefined);
  if (!rootReal) {
    delete facts.artifacts.assetSizes;
    return;
  }
  const isWithin = (parent: string, candidate: string): boolean => {
    const relative = path.relative(parent, candidate);
    return (
      relative === "" ||
      (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    );
  };
  const sizes: Record<string, number> = {};

  const orderedNames = [...names].sort(compareCodePoint);
  const resolved = await mapBounded(orderedNames, async (name) => {
    const normalizedName = normalizePath(name);
    const basename = path.basename(normalizedName);
    const candidates =
      outputRoots !== undefined
        ? outputRoots.flatMap((outputRoot) => {
            const normalizedRoot = normalizePath(outputRoot);
            if (
              normalizedName === normalizedRoot ||
              normalizedName.startsWith(`${normalizedRoot}/`)
            )
              return [path.join(root, name)];
            return [path.join(root, outputRoot, name)];
          })
        : [
            path.join(manifestDir, name),
            path.join(manifestDir, basename),
            path.join(root, name),
            path.join(root, "dist", name),
            path.join(root, "dist", basename),
            path.join(root, "build", name),
            path.join(root, "build", basename),
            ...facts.artifacts.emittedAssets
              .filter((emitted) => emitted === name)
              .map((emitted) => path.join(root, emitted)),
          ];

    const result: Record<string, number> = {};
    for (const candidate of candidates) {
      try {
        const candidateAbsolute = path.resolve(rootAbsolute, candidate);
        if (!isWithin(rootAbsolute, candidateAbsolute)) continue;
        const candidateReal = await fs.realpath(candidateAbsolute);
        if (!isWithin(rootReal, candidateReal)) continue;
        const stat = await fs.stat(candidateReal);
        if (!stat.isFile()) continue;
        const relative = relativePath(rootAbsolute, candidateAbsolute);
        result[relative] = stat.size;
        if (outputRoots === undefined || outputRoots.length === 1) {
          result[normalizedName] = stat.size;
          result[basename] = stat.size;
        }
        break;
      } catch {
        // Missing candidates are expected before a build or for remote-only names.
      }
    }
    return result;
  });
  for (const result of resolved) Object.assign(sizes, result);

  if (Object.keys(sizes).length > 0) facts.artifacts.assetSizes = sizes;
  else delete facts.artifacts.assetSizes;
}

/** Look up a sized asset by relative path, listed name, or basename. */
export function lookupAssetSize(
  sizes: Record<string, number> | undefined,
  asset: string,
): number | undefined {
  if (!sizes) return undefined;
  const normalized = normalizePath(asset);
  if (sizes[normalized] !== undefined) return sizes[normalized];
  const basename = path.basename(normalized);
  if (sizes[basename] !== undefined) return sizes[basename];
  return undefined;
}

export function sumAssetSizes(
  sizes: Record<string, number> | undefined,
  assets: readonly string[],
): number | undefined {
  let total = 0;
  let found = 0;
  for (const asset of assets) {
    const bytes = lookupAssetSize(sizes, asset);
    if (bytes === undefined) continue;
    total += bytes;
    found += 1;
  }
  return found > 0 ? total : undefined;
}

/**
 * Add the names that a custom `manifest.fileName` produces. Upstream derives the
 * stats name from it: core appends `-stats` (`getManifestFileName` in
 * `packages/sdk`), and the Vite plugin does too, except that `mf-manifest`
 * becomes `mf-stats`.
 */
function withConfiguredArtifactNames(
  names: ResolvedDoctorOptions["artifactNames"],
  manifests: unknown[],
): ResolvedDoctorOptions["artifactNames"] {
  const manifest = new Set(names.manifest);
  const stats = new Set(names.stats);
  for (const value of manifests) {
    if (!value || typeof value !== "object") continue;
    const { fileName } = value as { fileName?: unknown };
    if (typeof fileName !== "string") continue;
    const base = path.posix.basename(normalizePath(fileName)).replace(/\.json$/, "");
    if (!base || base === "..") continue;
    manifest.add(`${base}.json`);
    stats.add(`${base}-stats.json`);
    if (base === "mf-manifest") stats.add("mf-stats.json");
  }
  return { manifest: [...manifest], stats: [...stats] };
}

/**
 * Files of the current build, read through the compiler's own output file
 * system. Dev servers keep the output in memory, where the disk has either
 * nothing or a stale file from an earlier build. Paths are project-relative.
 */
export interface EmittedFiles {
  paths: string[];
  /** Byte size, or undefined when the compiler cannot provide the file. */
  size: (file: string) => Promise<number | undefined>;
  read: (file: string) => Promise<string | undefined>;
}

async function collectArtifacts(
  root: string,
  names: ResolvedDoctorOptions["artifactNames"],
  boundedRoots?: string[],
  tracker?: AnalysisBudgetTracker,
  analysisCache?: AnalysisContentCache,
  cacheIdentity?: string,
  emittedFiles?: EmittedFiles,
): Promise<ArtifactFacts> {
  const validateName = (name: string): string => {
    if (!name || path.isAbsolute(name) || path.win32.isAbsolute(name) || /^[A-Za-z]:/.test(name))
      throw new Error(`Artifact name must be a safe literal relative path: ${name}`);
    const normalized = normalizePath(name).replace(/^\.\//, "");
    if (!normalized || normalized.split("/").some((part) => part === ".."))
      throw new Error(`Artifact name must stay inside the project root: ${name}`);
    return normalized;
  };
  const manifestNames = names.manifest.map(validateName);
  const statsNames = names.stats.map(validateName);
  const rootReal = await fs.realpath(root);
  const allNames = [...manifestNames, ...statsNames];
  const patterns =
    boundedRoots !== undefined
      ? boundedRoots.flatMap((outputRoot) =>
          allNames.map((name) => {
            // `.` is the safe project-root fallback used when a build hook
            // omits outputPath. Keep normal recursive artifact discovery in
            // that case so dist/build artifacts still attach to the build.
            if (normalizePath(outputRoot) === ".")
              return name.includes("/") ? fg.escapePath(name) : `**/${fg.escapePath(name)}`;
            if (name.includes("/"))
              return fg.escapePath(normalizePath(path.posix.join(outputRoot, name)));
            // Enhanced/Rspack allows `manifest.filePath` to place the
            // manifest below the compiler output root. The root is already
            // bounded by the build hook, so recursive lookup here remains
            // safe while covering `dist/<custom-dir>/mf-manifest.json`.
            return `${fg.escapePath(normalizePath(outputRoot))}/**/${fg.escapePath(name)}`;
          }),
        )
      : allNames.map((name) =>
          name.includes("/") ? fg.escapePath(name) : `**/${fg.escapePath(name)}`,
        );
  const candidates = await fg([...new Set(patterns)], {
    cwd: root,
    // Build adapters provide already-bounded output roots. Some frameworks,
    // notably Nuxt, intentionally emit their Vite artifacts below
    // node_modules/.cache, so do not discard those exact bounded candidates.
    ignore: [...(boundedRoots === undefined ? ["**/node_modules/**"] : []), "**/.mf/**"],
    onlyFiles: true,
    dot: true,
    followSymbolicLinks: false,
  });
  const kindsFor = (file: string): ArtifactKind[] => {
    const normalized = normalizePath(file);
    const basename = path.posix.basename(normalized);
    const matches = (name: string): boolean =>
      normalized === name ||
      (!name.includes("/") && basename === name) ||
      Boolean(boundedRoots?.some((rootName) => normalized === path.posix.join(rootName, name)));
    return [
      ...(manifestNames.some(matches) ? (["manifest"] as const) : []),
      ...(statsNames.some(matches) ? (["stats"] as const) : []),
    ];
  };
  const records: ArtifactRecord[] = [];
  const artifact: ArtifactFacts = { records, emittedAssets: [] };
  const emittedPaths = new Set(emittedFiles?.paths.map(normalizePath));
  const files = [...new Set([...candidates.map(normalizePath), ...emittedPaths])].sort();
  const preflight = await mapBounded(files, async (file) => {
    const relative = file;
    const kinds = kindsFor(relative);
    if (kinds.length === 0) return undefined;
    const real = await fs.realpath(path.join(root, file)).catch(() => undefined);
    if (real && (path.relative(rootReal, real) || ".").startsWith("..")) return undefined;
    if (emittedFiles && emittedPaths.has(file)) {
      const bytes = await emittedFiles.size(file);
      if (bytes !== undefined) return { file, relative, kinds, bytes, emitted: true };
    }
    if (!real) return undefined;
    const stat = await fs.stat(path.join(root, file)).catch(() => undefined);
    if (!stat || !stat.isFile() || !Number.isSafeInteger(stat.size) || stat.size < 0)
      return undefined;
    return { file, relative, kinds, bytes: stat.size, emitted: false };
  });
  const selected: Array<{
    file: string;
    relative: string;
    kinds: ArtifactKind[];
    emitted: boolean;
    reservedBytes: number;
  }> = [];
  for (const candidate of preflight) {
    if (!candidate) continue;
    if (tracker && !tracker.checkWallTime()) break;
    if (
      tracker &&
      !tracker.reserve({ artifacts: candidate.kinds.length, serializedBytes: candidate.bytes })
    )
      continue;
    selected.push({ ...candidate, reservedBytes: candidate.bytes });
  }
  const contents = await mapBounded(selected, async ({ file, emitted, reservedBytes }) => {
    if (tracker && !tracker.checkWallTime()) return { kind: "skipped" as const };
    if (emitted) {
      const value = await emittedFiles?.read(file);
      if (value === undefined) return { kind: "read-failed" as const };
      return { kind: "read" as const, value, bytes: Buffer.byteLength(value, "utf8") };
    }
    const read = readUtf8AfterStatSize(path.join(root, file), reservedBytes);
    if (read === undefined) return { kind: "read-failed" as const };
    return { kind: "read" as const, value: read.source, bytes: read.bytes };
  });
  const parseable: Array<{ index: number; relative: string; value: string }> = [];
  const readFailed = new Set<number>();
  for (const [index, candidate] of selected.entries()) {
    const input = contents[index];
    if (input?.kind === "skipped") continue;
    if (input?.kind === "read-failed") {
      readFailed.add(index);
      continue;
    }
    if (!input) continue;
    if (tracker && input.bytes > candidate.reservedBytes) {
      if (!tracker.reserve({ serializedBytes: input.bytes - candidate.reservedBytes })) continue;
    }
    if (tracker && !tracker.checkWallTime()) break;
    parseable.push({ index, relative: candidate.relative, value: input.value });
  }
  const cached = new Map<number, unknown>();
  const misses: Array<{ index: number; relative: string; value: string; key?: string }> = [];
  for (const item of parseable) {
    const key = analysisCache
      ? analysisCacheKey("artifact", item.relative, contentDigest(item.value), cacheIdentity ?? "")
      : undefined;
    const value = key ? analysisCache?.get<unknown>(key) : undefined;
    if (value !== undefined) cached.set(item.index, value);
    else misses.push({ ...item, ...(key ? { key } : {}) });
  }
  const parsedMisses = await mapBounded(misses, async ({ value }) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return undefined;
    }
  });
  for (const [index, item] of misses.entries()) {
    const data = parsedMisses[index];
    if (data !== undefined) {
      cached.set(item.index, data);
      if (item.key) analysisCache?.set(item.key, data, Buffer.byteLength(item.value, "utf8"));
    }
  }
  const parseableIndices = new Set(parseable.map((item) => item.index));
  const parsedBySelected: Array<unknown | undefined> = Array.from({ length: selected.length });
  for (const item of parseable.entries())
    parsedBySelected[item[1].index] = cached.get(item[1].index);
  for (const [index, candidate] of selected.entries()) {
    if (!parseableIndices.has(index) && !readFailed.has(index)) continue;
    const data = parsedBySelected[index];
    const { relative, kinds } = candidate;
    for (const kind of kinds) {
      if (kind === "manifest") {
        const manifest = manifestFrom(data, relative);
        records.push({
          kind,
          path: relative,
          valid: manifest.valid,
          state: manifest.valid ? "valid" : "malformed",
          source: "discovered",
          manifest,
        });
      } else {
        const valid = !!data && typeof data === "object" && !Array.isArray(data);
        const stats: ArtifactStats = {
          path: relative,
          valid,
          ...(valid ? { data: data as Record<string, unknown> } : {}),
        };
        records.push({
          kind,
          path: relative,
          valid,
          state: valid ? "valid" : "malformed",
          source: "discovered",
          stats,
        });
      }
    }
  }
  records.sort((left, right) =>
    compareCodePoint(`${left.kind}:${left.path}`, `${right.kind}:${right.path}`),
  );
  // With bounded build roots, several nested manifests are valid evidence for
  // different compilations. Do not project an arbitrary first file into the
  // legacy singular fields; addBuildFacts will select the records linked to
  // each emitted output. This prevents a stale sibling manifest from shaping
  // config detection and rule results for the current build.
  const firstManifest =
    boundedRoots && records.filter((record) => record.kind === "manifest").length > 1
      ? undefined
      : records.find((record) => record.kind === "manifest")?.manifest;
  const firstStats =
    boundedRoots && records.filter((record) => record.kind === "stats").length > 1
      ? undefined
      : records.find((record) => record.kind === "stats")?.stats;
  if (firstManifest) artifact.manifest = firstManifest;
  if (firstStats) artifact.stats = firstStats;
  return artifact;
}

async function collectRuntimePluginContracts(
  root: string,
  plugins: string[] | undefined,
  sourceFiles: readonly string[],
  sourceTexts?: Readonly<Record<string, string>>,
): Promise<RuntimePluginContractFinding[]> {
  if (!plugins?.length) return [];
  const findings: RuntimePluginContractFinding[] = [];
  for (const plugin of plugins) {
    const result = await analyzeLocalRuntimePlugin(root, plugin, sourceFiles, sourceTexts);
    const relativeFile = result.file ? relativePath(root, result.file) : undefined;
    const file = relativeFile && !relativeFile.startsWith("[external]/") ? relativeFile : undefined;
    if (result.factory.kind === "invalid-factory") {
      findings.push({
        plugin,
        kind: "invalid-factory",
        reason: result.factory.reason,
        ...(file ? { file } : {}),
      });
    }
    if (result.cors.kind === "cors-parity") {
      findings.push({
        plugin,
        kind: "cors-parity",
        reason: result.cors.reason,
        confidence: result.cors.confidence,
        ...(file ? { file } : {}),
      });
    }
  }
  return findings;
}

type FederationArtifactConfig = {
  name?: unknown;
  filename?: unknown;
};

function literalRemoteEntryNames(config: FederationArtifactConfig): string[] {
  const filename = config.filename;
  if (typeof filename !== "string" || filename.length === 0 || filename.includes("[")) return [];
  return [normalizePath(filename).replace(/^\.\//, "")];
}

function artifactRemoteEntryNames(record: ArtifactRecord): string[] {
  if (record.kind !== "manifest" || !record.manifest.remoteEntry) return [];
  const entry = record.manifest.remoteEntry;
  const name = normalizePath(entry.name).replace(/^\.\//, "");
  const directory = normalizePath(entry.path ?? "")
    .replace(/^\.\//, "")
    .replace(/\/$/, "");
  const manifestDirectory = path.posix.dirname(normalizePath(record.path));
  const relativeEntry = path.posix.normalize(path.posix.join(directory, name));
  const candidates = [path.posix.join(manifestDirectory, relativeEntry)];
  // Some adapters put the manifest and its remote entry in the same output
  // directory while still serializing the output-directory name into
  // remoteEntry.name. Keep the artifact association scoped to that directory
  // instead of looking for a duplicated nested path.
  const manifestDirectoryName = path.posix.basename(manifestDirectory);
  const directoryPrefix = `${manifestDirectoryName}/`;
  if (manifestDirectoryName !== "." && relativeEntry.startsWith(directoryPrefix))
    candidates.push(
      path.posix.join(manifestDirectory, relativeEntry.slice(directoryPrefix.length)),
    );
  return [...new Set(candidates.map((candidate) => normalizePath(candidate).replace(/^\.\//, "")))];
}

function artifactStem(value: string): string {
  return path.posix
    .basename(normalizePath(value))
    .replace(/\.[^.]+$/, "")
    .replace(/(?:[-_.](?:manifest|stats)|(?:manifest|stats))$/i, "");
}

function recordMatchesInstance(
  record: ArtifactRecord,
  config: FederationArtifactConfig,
  allRecords: ArtifactRecord[] = [],
): boolean {
  const configuredName = typeof config.name === "string" ? config.name : undefined;
  if (
    record.kind === "manifest" &&
    configuredName &&
    (record.manifest.name === configuredName || record.manifest.id === configuredName)
  )
    return true;
  if (record.kind === "stats") {
    const directory = path.posix.dirname(normalizePath(record.path));
    const siblingManifests = allRecords.filter(
      (candidate) =>
        candidate.kind === "manifest" &&
        path.posix.dirname(normalizePath(candidate.path)) === directory,
    );
    const matchingManifests = siblingManifests.filter((candidate) =>
      recordMatchesInstance(candidate, config, allRecords),
    );
    if (matchingManifests.length === 1) {
      const onlySibling = siblingManifests.length === 1;
      const sharesStem = artifactStem(record.path) === artifactStem(matchingManifests[0]!.path);
      if (onlySibling || sharesStem) return true;
    }
  }
  const expectedEntries = literalRemoteEntryNames(config);
  const recordEntries = artifactRemoteEntryNames(record);
  return [...expectedEntries, ...recordEntries].some((expected) => {
    const normalizedRecord = normalizePath(record.path).replace(/^\.\//, "");
    return normalizedRecord === expected || normalizedRecord.endsWith(`/${expected}`);
  });
}

function artifactFactsForInstance(
  artifacts: ArtifactFacts,
  config: FederationArtifactConfig,
  instanceCount: number,
  instanceId?: string,
  allInstances?: Array<{ id: string; config: FederationArtifactConfig }>,
): ArtifactFacts {
  const records = artifacts.records ?? [];
  const selectedRecords =
    instanceCount <= 1
      ? records.slice()
      : records.filter((record) => {
          const candidates = (allInstances ?? [])
            .filter((instance) => recordMatchesInstance(record, instance.config, records))
            .map((instance) => instance.id);
          return candidates.length === 1
            ? candidates[0] === instanceId
            : candidates.length === 0 && recordMatchesInstance(record, config, records);
        });
  const selectedPaths = new Set(
    selectedRecords.map((record) => normalizePath(record.path).replace(/^\.\//, "")),
  );
  const expectedEntries = literalRemoteEntryNames(config);
  const manifestEntries = selectedRecords.flatMap(artifactRemoteEntryNames);
  const selectedDirectories = selectedRecords.map((record) =>
    path.posix.dirname(normalizePath(record.path).replace(/^\.\//, "")),
  );
  const pathMatches = (asset: string, expected: string): boolean => {
    const normalized = normalizePath(asset).replace(/^\.\//, "");
    const candidate = normalizePath(expected).replace(/^\.\//, "");
    return normalized === candidate || normalized.endsWith(`/${candidate}`);
  };
  const literalEntryIsUnambiguous = (asset: string): boolean => {
    const matches = (allInstances ?? []).filter((instance) =>
      literalRemoteEntryNames(instance.config).some((expected) => pathMatches(asset, expected)),
    );
    return matches.length <= 1;
  };
  const emittedAssets =
    instanceCount <= 1
      ? artifacts.emittedAssets.slice()
      : artifacts.emittedAssets.filter((asset) => {
          const normalized = normalizePath(asset).replace(/^\.\//, "");
          return (
            selectedPaths.has(normalized) ||
            manifestEntries.some((expected) => pathMatches(normalized, expected)) ||
            (expectedEntries.some((expected) => pathMatches(normalized, expected)) &&
              literalEntryIsUnambiguous(normalized) &&
              (selectedDirectories.length === 0 ||
                selectedDirectories.some(
                  (directory) =>
                    directory === "." ||
                    normalized === directory ||
                    normalized.startsWith(`${directory}/`),
                )))
          );
        });
  const manifest = selectedRecords.find((record) => record.kind === "manifest")?.manifest;
  const stats = selectedRecords.find((record) => record.kind === "stats")?.stats;
  const selectedAssetPaths = new Set([
    ...emittedAssets,
    ...selectedRecords.map((record) => record.path),
  ]);
  const assetSizes = artifacts.assetSizes
    ? Object.fromEntries(
        Object.entries(artifacts.assetSizes).filter(([asset]) => {
          const normalized = normalizePath(asset);
          return selectedAssetPaths.has(asset) || selectedAssetPaths.has(normalized);
        }),
      )
    : undefined;
  return {
    ...(manifest ? { manifest } : {}),
    ...(stats ? { stats } : {}),
    ...(selectedRecords.length > 0 ? { records: selectedRecords } : { records: [] }),
    emittedAssets: emittedAssets.sort(compareCodePoint),
    ...(assetSizes && Object.keys(assetSizes).length > 0 ? { assetSizes } : {}),
  };
}

function localSourcePath(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const normalized = normalizePath(value).replace(/^\.\//, "");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.startsWith("[external]/") ||
    normalized.includes("://")
  )
    return undefined;
  return normalized;
}

function instanceRemoteNames(config: NormalizedMFConfig): Set<string> {
  const names = new Set<string>();
  for (const [alias, remote] of Object.entries(config.remotes)) {
    names.add(alias);
    names.add(remote.name);
    if (remote.alias) names.add(remote.alias);
  }
  return names;
}

function rawScanForInstance(
  scan: RawImportScan,
  config: NormalizedMFConfig,
): { scan: RawImportScan; sourceScope: ImportSourceScope } {
  const availableFiles = new Set(scan.sourceFiles);
  const sourceFiles = new Set<string>();
  const addFile = (file: string): void => {
    if (availableFiles.has(file)) sourceFiles.add(file);
  };
  for (const file of Object.values(config.exposes)) {
    const local = localSourcePath(file);
    if (local) addFile(local);
  }
  for (const plugin of config.runtimePlugins ?? []) {
    const local = localSourcePath(plugin);
    if (local) addFile(local);
  }
  const remoteNames = instanceRemoteNames(config);
  const sharedNames = new Set(Object.keys(config.shared));
  for (const [specifier, files] of scan.specifierFiles) {
    const packageRoot = packageName(specifier);
    if (!remoteNames.has(packageRoot) && !sharedNames.has(packageRoot)) continue;
    for (const file of files) addFile(file);
  }

  const specifierFiles = new Map<string, Set<string>>();
  const specifierDynamic = new Map<string, boolean>();
  const reexportOnly = new Set<string>();
  for (const [specifier, files] of scan.specifierFiles) {
    const selected = new Set([...files].filter((file) => sourceFiles.has(file)));
    if (selected.size === 0) continue;
    specifierFiles.set(specifier, selected);
    specifierDynamic.set(specifier, scan.specifierDynamic.get(specifier) === true);
    if (scan.reexportOnly.has(specifier)) reexportOnly.add(specifier);
  }
  const scopedScan: RawImportScan = {
    sourceFiles: [...sourceFiles].sort(compareCodePoint),
    specifierDynamic,
    reexportOnly,
    specifierFiles,
    remoteSpecifiers: new Set(
      [...scan.remoteSpecifiers].filter((specifier) => specifierFiles.has(specifier)),
    ),
    unresolvedDynamic: scan.unresolvedDynamic.filter((item) => sourceFiles.has(item.file)),
    sourceReadFailures: scan.sourceReadFailures.filter((file) => sourceFiles.has(file)),
    ...(scan.budget ? { budget: scan.budget } : {}),
  };
  const hasFederatedSurface =
    Object.keys(config.exposes).length > 0 ||
    Object.keys(config.remotes).length > 0 ||
    Object.keys(config.shared).length > 0;
  return {
    scan: scopedScan,
    sourceScope:
      scan.budget?.status !== "complete" || scan.budget?.exceeded.length
        ? "partial"
        : hasFederatedSurface && sourceFiles.size === 0
          ? "partial"
          : "instance",
  };
}

function importsForInstance(
  imports: ImportFacts,
  scan: RawImportScan,
  config: NormalizedMFConfig,
  multipleInstances: boolean,
): ImportFacts {
  if (!multipleInstances) return imports;
  const remoteAliases = instanceRemoteNames(config);
  const scoped = rawScanForInstance(scan, config);
  const sourceEvidence = new Set<ImportEvidenceSource>();
  if (scoped.scan.sourceFiles.length > 0) sourceEvidence.add("source");
  if (imports.evidenceSources.includes("manifest")) sourceEvidence.add("manifest");
  const source = finalizeImports({
    scan: scoped.scan,
    remoteAliases,
    manifestRemotes: [],
    runtimePackages: [],
    runtimeRemotes: [],
    evidenceSources: sourceEvidence,
    depth: imports.depth ?? "direct",
  });
  const remotes = new Set(source.remotes);
  for (const remote of imports.remotes) if (remoteAliases.has(remote)) remotes.add(remote);
  return {
    ...imports,
    sourceFiles: source.sourceFiles,
    specifiers: source.specifiers,
    packages: source.packages,
    dynamicPackages: source.dynamicPackages,
    remotes: [...remotes].sort(compareCodePoint),
    unresolvedDynamic: source.unresolvedDynamic,
    ...(source.sourceReadFailures ? { sourceReadFailures: source.sourceReadFailures } : {}),
    evidenceSources: [...sourceEvidence].sort(compareCodePoint),
    depth: imports.depth ?? "direct",
    deepImports: source.deepImports ?? [],
    deepImportFiles: source.deepImportFiles ?? {},
    sourceScope: scoped.sourceScope,
  };
}

async function sanitizeNormalizedModuleFederation(
  root: string,
  normalized: import("./types.js").NormalizedMFConfig,
  scan: RawImportScan,
): Promise<void> {
  for (const [key, target] of Object.entries(normalized.exposes)) {
    const safeTarget = safeConfigSpecifier(root, target);
    try {
      await fs.access(path.resolve(root, target));
      if (!scan.budget?.exceeded.length && !scan.sourceFiles.includes(normalizePath(safeTarget)))
        scan.sourceFiles.push(normalizePath(safeTarget));
    } catch {
      // Missing expose paths are reported from this collected absence.
    }
    normalized.exposes[key] = safeTarget;
  }
  if (normalized.runtimePlugins)
    normalized.runtimePlugins = normalized.runtimePlugins.map((plugin) =>
      safeConfigSpecifier(root, plugin),
    );
  if (normalized.implementation)
    normalized.implementation = safeConfigSpecifier(root, normalized.implementation);
  if (normalized.treeShaking?.directory)
    normalized.treeShaking.directory = safeConfigSpecifier(root, normalized.treeShaking.directory);
  if (normalized.vite?.virtualModuleDir)
    normalized.vite.virtualModuleDir = safeConfigSpecifier(root, normalized.vite.virtualModuleDir);
}

function instanceArtifactCandidates(
  record: ArtifactRecord,
  instances: FederationInstanceFacts[],
  records: ArtifactRecord[] = [],
): string[] {
  return instances
    .filter((instance) => recordMatchesInstance(record, instance.moduleFederation, records))
    .map((instance) => instance.id);
}

function instanceBuildAssets(
  build: BuildRecord,
  instance: FederationInstanceFacts,
  instances: FederationInstanceFacts[],
  records: ArtifactRecord[],
): string[] {
  if (instances.length <= 1) return build.emittedAssets.slice();
  const assignedPaths = new Set(
    records
      .filter((record) => {
        const candidates = instanceArtifactCandidates(record, instances, records);
        return candidates.length === 1 && candidates[0] === instance.id;
      })
      .map((record) => record.path),
  );
  const expectedEntries = literalRemoteEntryNames(instance.moduleFederation);
  const manifestEntries = (instance.artifacts.records ?? []).flatMap(artifactRemoteEntryNames);
  const selectedDirectories = (instance.artifacts.records ?? []).map((record) =>
    path.posix.dirname(normalizePath(record.path).replace(/^\.\//, "")),
  );
  const explicitlyScopedToInstance =
    build.federationInstanceIds?.length === 1 && build.federationInstanceIds[0] === instance.id;
  return build.emittedAssets.filter((asset) => {
    const normalized = normalizePath(asset);
    const pathMatches = (expected: string): boolean => {
      const candidate = normalizePath(expected).replace(/^\.\//, "");
      return normalized === candidate || normalized.endsWith(`/${candidate}`);
    };
    return (
      assignedPaths.has(normalized) ||
      manifestEntries.some(pathMatches) ||
      (expectedEntries.some(pathMatches) &&
        (explicitlyScopedToInstance ||
          selectedDirectories.some(
            (directory) =>
              directory === "." ||
              normalized === directory ||
              normalized.startsWith(`${directory}/`),
          )))
    );
  });
}

function buildInstanceCandidates(
  build: BuildRecord,
  instances: FederationInstanceFacts[],
  records: ArtifactRecord[],
): string[] {
  if (instances.length <= 1) return instances.map((instance) => instance.id);
  const matches = instances.filter((instance) => {
    const artifactMatch = build.artifacts.some((record) => {
      const candidates = instanceArtifactCandidates(record, instances, records);
      return candidates.length === 1 && candidates[0] === instance.id;
    });
    const expectedEntries = literalRemoteEntryNames(instance.moduleFederation);
    const manifestEntries = records
      .filter((record) => {
        const candidates = instanceArtifactCandidates(record, instances, records);
        return candidates.length === 1 && candidates[0] === instance.id;
      })
      .flatMap(artifactRemoteEntryNames);
    const assetMatch = build.emittedAssets.some((asset) => {
      const normalized = normalizePath(asset).replace(/^\.\//, "");
      return [...expectedEntries, ...manifestEntries].some((expected) => {
        const candidate = normalizePath(expected).replace(/^\.\//, "");
        return normalized === candidate || normalized.endsWith(`/${candidate}`);
      });
    });
    return artifactMatch || assetMatch;
  });
  return matches.map((instance) => instance.id).sort(compareCodePoint);
}

function attachFederationInstanceBuilds(facts: ProjectFacts): void {
  const instances = facts.federationInstances;
  if (!instances?.length || !facts.builds?.length) return;
  const records = facts.artifacts.records ?? [];
  for (const instance of instances) {
    const collectedArtifacts = artifactFactsForInstance(
      facts.artifacts,
      instance.moduleFederation,
      instances.length,
      instance.id,
      instances.map((item) => ({ id: item.id, config: item.moduleFederation })),
    );
    const builds = facts.builds
      .filter(
        (build) =>
          !build.federationInstanceIds || build.federationInstanceIds.includes(instance.id),
      )
      .map((build) => {
        const artifacts = build.artifacts.flatMap((record) => {
          const candidates = instanceArtifactCandidates(record, instances, records);
          if (instances.length <= 1 || (candidates.length === 1 && candidates[0] === instance.id))
            return [
              record.federationInstanceId
                ? record
                : Object.assign({}, record, { federationInstanceId: instance.id }),
            ];
          return [];
        });
        return Object.assign({}, build, {
          federationInstanceIds: [instance.id],
          emittedAssets: instanceBuildAssets(build, instance, instances, records),
          artifacts,
        });
      });
    const currentRecords = builds.flatMap((build) => build.artifacts);
    const recordsForInstance = (
      currentRecords.length > 0 ? currentRecords : (instance.artifacts.records ?? [])
    ).map((record) =>
      record.federationInstanceId
        ? record
        : Object.assign({}, record, { federationInstanceId: instance.id }),
    );
    const emittedAssets = [
      ...new Set([
        ...instance.artifacts.emittedAssets,
        ...collectedArtifacts.emittedAssets,
        ...builds.flatMap((build) => build.emittedAssets),
      ]),
    ].sort();
    const assetSizes = facts.artifacts.assetSizes
      ? Object.fromEntries(
          Object.entries(facts.artifacts.assetSizes).filter(([asset]) =>
            emittedAssets.includes(normalizePath(asset)),
          ),
        )
      : undefined;
    const manifest =
      recordsForInstance.find((record) => record.kind === "manifest")?.manifest ??
      instance.artifacts.manifest;
    const stats =
      recordsForInstance.find((record) => record.kind === "stats")?.stats ??
      instance.artifacts.stats;
    instance.builds = builds;
    instance.artifacts = {
      ...(manifest ? { manifest } : {}),
      ...(stats ? { stats } : {}),
      records: recordsForInstance,
      emittedAssets,
      ...(assetSizes && Object.keys(assetSizes).length > 0 ? { assetSizes } : {}),
    };
    instance.capabilities = {
      ...instance.capabilities,
      emittedAssets:
        builds.length > 0 &&
        builds.every((build) => build.capabilities.emittedAssets.state === "exact"),
      manifest: manifest !== undefined,
      stats: stats !== undefined,
    };
  }
}

/** In-memory collect result. `sourceTexts` must never be written to project.json. */
interface CollectedProject {
  facts: ProjectFacts;
  sourceTexts: Readonly<Record<string, string>>;
}

export async function collectProjectFacts(
  options: ResolvedDoctorOptions,
  boundedRoots?: string[],
): Promise<ProjectFacts> {
  return (await collectProjectAnalysis(options, boundedRoots)).facts;
}

export async function collectProjectAnalysis(
  options: ResolvedDoctorOptions,
  boundedRoots?: string[],
  emittedFiles?: EmittedFiles,
): Promise<CollectedProject> {
  const packageJson = await readPackage(options.root);
  const declared = {
    ...packageJson.peerDependencies,
    ...packageJson.devDependencies,
    ...packageJson.dependencies,
  };
  const instanceInputs =
    options.moduleFederationInstances && options.moduleFederationInstances.length > 0
      ? options.moduleFederationInstances
      : options.moduleFederation
        ? [{ config: options.moduleFederation }]
        : [];
  const descriptors = describeFederationInstances(instanceInputs);
  const instanceScoped = options.moduleFederationInstances !== undefined || descriptors.length > 1;
  const tracker = new AnalysisBudgetTracker(options.analysisBudgets);
  const scan = await scanProjectImports(options, tracker);
  const cacheIdentity = createAnalysisCacheIdentity(options);
  const artifacts = await collectArtifacts(
    options.root,
    withConfiguredArtifactNames(
      options.artifactNames,
      descriptors.map((descriptor) => descriptor.config.manifest),
    ),
    boundedRoots,
    tracker,
    options.analysisCache,
    cacheIdentity,
    emittedFiles,
  );
  const normalizedInstances = descriptors.flatMap((descriptor) => {
    const normalized = normalizeModuleFederation(descriptor.config, { bundler: options.bundler });
    return normalized ? [{ descriptor, normalized }] : [];
  });
  const normalizedMf = normalizedInstances[0]?.normalized ?? detectFromManifest(artifacts.manifest);
  for (const { normalized } of normalizedInstances)
    await sanitizeNormalizedModuleFederation(options.root, normalized, scan);
  if (normalizedMf && normalizedInstances.length === 0)
    await sanitizeNormalizedModuleFederation(options.root, normalizedMf, scan);
  scan.sourceFiles.sort(compareCodePoint);

  const remoteAliases = new Set(
    normalizedInstances.flatMap(({ normalized }) =>
      Object.entries(normalized.remotes).flatMap(([alias, remote]) =>
        [alias, remote.name, remote.alias].filter((value): value is string => Boolean(value)),
      ),
    ),
  );
  const manifestRemotes = (artifacts.manifest?.remotes ?? [])
    .flatMap((remote) => [remote.name, remote.alias])
    .filter((value): value is string => Boolean(value));
  const traceHints = await runtimeTraceHints(options.runtimeTrace);
  const evidenceSources = new Set<ImportEvidenceSource>();
  if (
    scan.sourceFiles.length > 0 ||
    scan.specifierDynamic.size > 0 ||
    scan.unresolvedDynamic.length > 0 ||
    scan.sourceReadFailures.length > 0
  )
    evidenceSources.add("source");
  if (manifestRemotes.length > 0) evidenceSources.add("manifest");
  if (traceHints.used) evidenceSources.add("runtime-trace");

  const imports = finalizeImports({
    scan,
    remoteAliases,
    manifestRemotes,
    runtimePackages: traceHints.packages,
    runtimeRemotes: traceHints.remotes,
    evidenceSources,
    depth: options.sharedPolicy.importDepth,
  });

  const resolveInstalled =
    (options.bundler === "rspack" || options.bundler === "rsbuild") &&
    declared["@rspack/core"] === undefined
      ? { ...declared, "@rspack/core": "*" }
      : declared;
  const installed = await installedVersions(options.root, resolveInstalled);
  const bundlerPackage = {
    vite: "vite",
    rspack: "@rspack/core",
    rsbuild: "@rsbuild/core",
    webpack: "webpack",
    modern: "@modern-js/app-tools",
    unknown: "",
  }[options.bundler];
  const bundlerVersion = bundlerPackage
    ? (options.bundlerVersion ?? installed[bundlerPackage])
    : options.bundlerVersion;
  const canonicalContext = {
    adapter: {
      name: options.bundler,
      version: bundlerVersion ?? "unknown",
      packId: "unknown",
    },
    bundler: {
      name: options.bundler,
      version: bundlerVersion ?? "unknown",
    },
  };
  const canonicalInstances = normalizedInstances.map(({ descriptor }) => ({
    descriptor,
    canonical: readCanonicalModuleFederationConfig(descriptor.config, canonicalContext),
  }));
  const canonicalConfig =
    canonicalInstances[0]?.canonical ??
    (options.moduleFederation
      ? readCanonicalModuleFederationConfig(options.moduleFederation, canonicalContext)
      : undefined);
  const instanceImports = new Map(
    normalizedInstances.map(({ descriptor, normalized }) => [
      descriptor.id,
      importsForInstance(imports, scan, normalized, normalizedInstances.length > 1),
    ]),
  );
  const instanceCanonical = new Map(
    canonicalInstances.map(({ descriptor, canonical }) => [descriptor.id, canonical]),
  );
  const lifecycle =
    options.bundler === "vite"
      ? (options.viteLifecycle ?? (await detectViteLifecycle(options.root)))
      : undefined;
  const facts: ProjectFacts = {
    schemaVersion: 1,
    project: {
      name: packageJson.name ?? path.basename(options.root),
      root: ".",
      ...(options.federationGroup ? { federationGroup: options.federationGroup } : {}),
    },
    bundler: {
      name: options.bundler,
      mode: options.mode,
      ...(bundlerVersion ? { version: bundlerVersion } : {}),
      ...(instanceScoped && descriptors.length > 0
        ? { federationInstances: federationInstanceRefs(descriptors) }
        : {}),
      ...(lifecycle ? { lifecycle } : {}),
      ...(options.viteConfigFacts ? { viteConfig: options.viteConfigFacts } : {}),
      ...(options.splitChunksFacts ? { splitChunks: options.splitChunksFacts } : {}),
      ...(options.transformImportLibraries
        ? { transformImportLibraries: options.transformImportLibraries }
        : {}),
      ...(options.externals !== undefined ? { externals: options.externals } : {}),
      ...(options.resolveAliases !== undefined ? { resolveAliases: options.resolveAliases } : {}),
      ...(options.resolveAliasFunction ? { resolveAliasFunction: true } : {}),
    },
    capabilities: {
      config: options.moduleFederation !== undefined || descriptors.length > 0,
      sourceImports: true,
      manifest: artifacts.manifest !== undefined,
      stats: artifacts.stats !== undefined,
      emittedAssets: false,
      installedVersions: true,
    },
    dependencies: {
      declared: Object.fromEntries(
        Object.entries(declared).sort(([a], [b]) => compareCodePoint(a, b)),
      ),
      installed,
    },
    imports,
    artifacts,
    ...(canonicalConfig ? { canonicalConfig } : {}),
  };
  if (normalizedMf) facts.moduleFederation = normalizedMf;
  if (instanceScoped && normalizedInstances.length > 0) {
    facts.federationInstances = normalizedInstances.map(({ descriptor, normalized }) => {
      const instanceArtifacts = artifactFactsForInstance(
        artifacts,
        descriptor.config,
        normalizedInstances.length,
        descriptor.id,
        descriptors.map((item) => ({ id: item.id, config: item.config })),
      );
      const instanceCanonicalConfig = instanceCanonical.get(descriptor.id);
      const instance: FederationInstanceFacts = {
        id: descriptor.id,
        pluginName: descriptor.pluginName,
        configDigest: descriptor.configDigest,
        registrationGroup: descriptor.registrationGroup,
        moduleFederation: normalized,
        capabilities: {
          config: true,
          manifest: instanceArtifacts.manifest !== undefined,
          stats: instanceArtifacts.stats !== undefined,
          sourceImports: true,
          emittedAssets: false,
          installedVersions: true,
        },
        imports: instanceImports.get(descriptor.id) ?? imports,
        artifacts: instanceArtifacts,
      };
      if (instanceCanonicalConfig !== undefined) instance.canonicalConfig = instanceCanonicalConfig;
      return instance;
    });
  }
  if (tracker.checkWallTime()) {
    const runtimePluginContracts = await collectRuntimePluginContracts(
      options.root,
      normalizedMf?.runtimePlugins,
      imports.sourceFiles,
      scan.sourceTexts,
    );
    if (runtimePluginContracts.length > 0) facts.runtimePluginContracts = runtimePluginContracts;
    if (facts.federationInstances) {
      for (const instance of facts.federationInstances) {
        if (!tracker.checkWallTime()) break;
        const contracts = await collectRuntimePluginContracts(
          options.root,
          instance.moduleFederation.runtimePlugins,
          instance.imports.sourceFiles,
          scan.sourceTexts,
        );
        if (contracts.length > 0) instance.runtimePluginContracts = contracts;
      }
    }
    if (tracker.checkWallTime()) await attachAssetSizes(facts, options.root);
  }
  // Plugin and asset-size collection can consume the remaining wall-time
  // budget. Publish the shared tracker snapshot only after both phases.
  facts.analysis = tracker.report(scan.sourceReadFailures.length > 0 ? "unknown" : "complete");
  return {
    facts,
    sourceTexts: Object.freeze({ ...scan.sourceTexts }),
  };
}

export interface BuildDiagnostics {
  moduleFederationPluginCount?: number;
  moduleFederationInstances?: import("./types.js").ModuleFederationInstanceInput[];
  outputPublicPathKind?: OutputPublicPathKind;
  /** Public bundler externals names when the adapter observed compiler/config. */
  externals?: string[];
  outputFilename?: string;
  outputUniqueName?: string;
  resolveAliases?: Record<string, string>;
  resolveAliasFunction?: boolean;
  splitChunks?: import("./types.js").SplitChunksFacts;
  /** Public `source.transformImport` library names when the adapter observed config. */
  transformImportLibraries?: string[];
  /** Set when the adapter can read the output through the compiler. */
  emittedFiles?: EmittedFiles;
}

function buildOutputOrderKey(output: BuildOutputInput): string {
  const emittedAssets = output.emittedAssets.slice().sort();
  const federationInstanceIds = output.federationInstanceIds?.slice().sort();
  const primary = `${output.adapter}:${output.compilerName ?? ""}:${output.compilationName ?? ""}:${output.hash ?? ""}:${output.outputRoot ?? ""}:${emittedAssets.join(",")}:${federationInstanceIds?.join(",") ?? ""}:${output.sourceHook}:${stableStringify(output.modernContext ?? {}) ?? ""}`;
  // Keep the established primary precedence while making otherwise identical
  // outputs deterministic across all metadata fields.
  const tieBreaker =
    stableStringify({
      ...output,
      emittedAssets,
      federationInstanceIds,
    }) ?? "";
  return `${primary}\u0000${tieBreaker}`;
}

function orderBuildOutputs(outputs: BuildOutputInput[]): BuildOutputInput[] {
  return outputs
    .slice()
    .sort((left, right) => compareCodePoint(buildOutputOrderKey(left), buildOutputOrderKey(right)));
}

function outputArtifacts(
  facts: ProjectFacts,
  output: BuildOutputInput,
  outputRoot: string | undefined,
  buildId: string,
): ArtifactRecord[] {
  const artifactRecords: ArtifactRecord[] = [];
  for (const record of facts.artifacts.records ?? []) {
    const belongsToOutput = (() => {
      if (!outputRoot || output.buildWrite === false) return false;
      if (
        outputRoot !== "." &&
        record.path !== outputRoot &&
        !record.path.startsWith(`${outputRoot}/`)
      )
        return false;
      const relativeArtifact =
        outputRoot === "." ? record.path : record.path.slice(`${outputRoot}/`.length);
      return output.emittedAssets.some((asset) => normalizePath(asset) === relativeArtifact);
    })();
    if (belongsToOutput)
      artifactRecords.push(Object.assign({}, record, { source: "emitted" as const, buildId }));
  }
  return artifactRecords;
}

function outputCapabilities(
  output: BuildOutputInput,
  artifactRecords: ArtifactRecord[],
): BuildRecord["capabilities"] {
  const outputRootCapability = output.outputRoot
    ? {
        state: "exact" as const,
        reason: "Resolved output root was public.",
        source: output.sourceHook,
      }
    : {
        state: "unavailable" as const,
        reason: "The adapter did not expose an output root.",
        source: output.sourceHook,
      };
  const emittedCapability =
    output.buildWrite === false
      ? {
          state: "not-applicable" as const,
          reason: "Build writing was disabled; no files were written.",
          source: output.sourceHook,
        }
      : output.emittedAssetsSource === "output-root-scan" &&
          !output.emittedAssetsComplete &&
          output.emittedAssets.length > 0
        ? {
            state: "partial" as const,
            reason:
              "Asset names came from a bounded output-root scan after an empty public bundle.",
            source: "closeBundle",
          }
        : output.emittedAssetsSource === "output-root-scan" && output.emittedAssetsComplete
          ? {
              state: "exact" as const,
              reason: "Asset names came from a complete bounded output-root scan.",
              source: output.sourceHook,
            }
          : output.emittedAssets.length > 0
            ? {
                state: "exact" as const,
                reason: "Asset names came from the public bundle.",
                source: output.sourceHook,
              }
            : {
                state: "partial" as const,
                reason: "The public bundle contained no asset names.",
                source: output.sourceHook,
              };
  const artifactCapability =
    output.buildWrite === false
      ? {
          state: "not-applicable" as const,
          reason: "Artifacts cannot be emitted when writing is disabled.",
          source: output.sourceHook,
        }
      : {
          state: artifactRecords.length > 0 ? ("exact" as const) : ("partial" as const),
          reason:
            artifactRecords.length > 0
              ? "Artifacts matched inside this output root."
              : "No configured artifact was found in this output.",
          source: output.sourceHook,
        };
  const modeCapability = output.effectiveMode
    ? {
        state: "exact" as const,
        reason: "Effective mode came from public resolved config.",
        source: output.sourceHook,
      }
    : {
        state: "unavailable" as const,
        reason: "The adapter did not expose an effective build mode.",
        source: output.sourceHook,
      };
  const targetCapability =
    output.target || output.targetKind
      ? {
          state: "exact" as const,
          reason: "Target came from public config.",
          source: output.sourceHook,
        }
      : {
          state: "unavailable" as const,
          reason: "The adapter did not expose a target.",
          source: output.sourceHook,
        };
  return {
    outputRoot: outputRootCapability,
    emittedAssets: emittedCapability,
    artifacts: artifactCapability,
    effectiveMode: modeCapability,
    target: targetCapability,
  };
}

function buildRecordForOutput(
  facts: ProjectFacts,
  output: BuildOutputInput,
  root: string,
  index: number,
): BuildRecord {
  const id = `${output.adapter}-build-${index + 1}`;
  const outputRoot = output.outputRoot
    ? relativePath(root, path.resolve(root, output.outputRoot))
    : undefined;
  const emittedAssets = (output.buildWrite === false ? [] : output.emittedAssets)
    .map((asset) =>
      outputRoot ? normalizePath(path.posix.join(outputRoot, asset)) : normalizePath(asset),
    )
    .sort(compareCodePoint);
  const artifactRecords = outputArtifacts(facts, output, outputRoot, id);
  const build: BuildRecord = {
    id,
    adapter: output.adapter,
    bundler: output.bundler,
    emittedAssets,
    artifacts: artifactRecords,
    capabilities: outputCapabilities(output, artifactRecords),
    sourceHook: output.sourceHook,
  };
  if (output.federationInstanceIds) {
    build.federationInstanceIds = [...new Set(output.federationInstanceIds)].sort(compareCodePoint);
  } else if (facts.federationInstances) {
    const inferred = buildInstanceCandidates(
      build,
      facts.federationInstances,
      facts.artifacts.records ?? [],
    );
    build.federationInstanceIds =
      inferred.length > 0
        ? inferred
        : facts.federationInstances.map((instance) => instance.id).sort(compareCodePoint);
  }
  if (output.compilerName) build.compilerName = output.compilerName;
  if (output.compilationName) build.compilationName = output.compilationName;
  if (output.hash) build.hash = output.hash;
  if (output.flavor) build.flavor = output.flavor;
  if (output.engine) build.engine = output.engine;
  if (outputRoot) build.outputRoot = outputRoot;
  if (output.effectiveMode) build.effectiveMode = output.effectiveMode;
  if (output.target) build.target = output.target;
  if (output.targetKind) build.targetKind = output.targetKind;
  if (output.modernContext) build.modernContext = output.modernContext;
  return build;
}

function projectLegacyBuildFacts(facts: ProjectFacts, builds: BuildRecord[]): void {
  if (builds.length === 0) return;
  // Compatibility view: deterministic primary-build projection.
  const projectedAssets = [...new Set(builds.flatMap((build) => build.emittedAssets))].sort(
    compareCodePoint,
  );
  if (projectedAssets.length > 0) facts.artifacts.emittedAssets = projectedAssets;
  facts.capabilities.emittedAssets =
    builds.length > 0 &&
    builds.every((build) => build.capabilities.emittedAssets.state === "exact");
  const currentRecords = builds.flatMap((build) => build.artifacts);
  const firstCurrent = (kind: ArtifactKind) => {
    const records = currentRecords
      .filter((record) => record.kind === kind)
      .sort((left, right) => compareCodePoint(left.path, right.path));
    // Prefer malformed current evidence so a valid artifact from another
    // output cannot hide a broken artifact from this build cycle.
    return records.find((record) => !record.valid) ?? records[0];
  };
  const currentManifestRecord = firstCurrent("manifest");
  const currentStatsRecord = firstCurrent("stats");
  if (currentManifestRecord) {
    if (currentManifestRecord.manifest) facts.artifacts.manifest = currentManifestRecord.manifest;
    else delete facts.artifacts.manifest;
  }
  if (currentStatsRecord) {
    if (currentStatsRecord.stats) facts.artifacts.stats = currentStatsRecord.stats;
    else delete facts.artifacts.stats;
  }
  // A multi-environment build can legitimately contain one manifest/stats
  // pair per output root. `collectArtifacts` keeps the singular legacy
  // projection empty until build records link those files to an emitted
  // output. Once that linkage is known, publish the capability as present so
  // a valid Nitro/Nuxt client artifact is not reported as partial analysis.
  facts.capabilities.manifest = facts.artifacts.manifest !== undefined;
  facts.capabilities.stats = facts.artifacts.stats !== undefined;
}

export async function addBuildFacts(
  facts: ProjectFacts,
  assets: string[],
  root: string,
  diagnostics?: BuildDiagnostics,
  outputs?: BuildOutputInput[],
): Promise<ProjectFacts> {
  if (assets.length > 0) {
    facts.artifacts.emittedAssets = assets
      .map((item) => relativePath(root, path.resolve(root, item)))
      .sort();
  }
  facts.capabilities.emittedAssets = assets.length > 0;
  if (diagnostics?.moduleFederationPluginCount !== undefined)
    facts.bundler.moduleFederationPluginCount = diagnostics.moduleFederationPluginCount;
  if (diagnostics?.outputPublicPathKind)
    facts.bundler.outputPublicPathKind = diagnostics.outputPublicPathKind;
  if (diagnostics?.externals !== undefined) facts.bundler.externals = diagnostics.externals;
  if (diagnostics?.outputFilename) facts.bundler.outputFilename = diagnostics.outputFilename;
  if (diagnostics?.outputUniqueName) facts.bundler.outputUniqueName = diagnostics.outputUniqueName;
  if (diagnostics?.resolveAliases !== undefined)
    facts.bundler.resolveAliases = diagnostics.resolveAliases;
  if (diagnostics?.resolveAliasFunction) facts.bundler.resolveAliasFunction = true;
  if (diagnostics?.splitChunks) facts.bundler.splitChunks = diagnostics.splitChunks;
  if (diagnostics?.transformImportLibraries !== undefined)
    facts.bundler.transformImportLibraries = diagnostics.transformImportLibraries;
  if (outputs) {
    const orderedOutputs = orderBuildOutputs(outputs);
    const builds = orderedOutputs.map((output, index) =>
      buildRecordForOutput(facts, output, root, index),
    );
    facts.builds = builds;
    projectLegacyBuildFacts(facts, builds);
  }
  const recordedOutputRoots = facts.builds
    ?.filter((build) => build.capabilities.emittedAssets.state !== "not-applicable")
    .map((build) => build.outputRoot)
    .filter((value): value is string => Boolean(value));
  await attachAssetSizes(facts, root, recordedOutputRoots);
  attachFederationInstanceBuilds(facts);
  return facts;
}
