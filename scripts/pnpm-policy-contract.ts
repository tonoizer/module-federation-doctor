import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EXACT_ENTRY =
  /^((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)@(\d+\.\d+\.\d+)((?:\s+\|\|\s+\d+\.\d+\.\d+)*)$/;

const REQUIRED_SCALARS = {
  minimumReleaseAge: "14400",
  minimumReleaseAgeStrict: "true",
  minimumReleaseAgeIgnoreMissingTime: "false",
  trustPolicy: "no-downgrade",
  trustLockfile: "false",
  blockExoticSubdeps: "true",
  dangerouslyAllowAllBuilds: "false",
} as const;

const EXCLUDE_LISTS = ["minimumReleaseAgeExclude", "trustPolicyExclude"] as const;

function unquote(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

/** Read the top-level scalars and dash lists this contract checks. */
export function parseWorkspacePolicy(source: string): {
  scalars: Record<string, string>;
  lists: Record<string, string[]>;
} {
  const scalars: Record<string, string> = {};
  const lists: Record<string, string[]> = {};
  let listKey: string | null = null;
  for (const line of source.replaceAll("\r\n", "\n").split("\n")) {
    if (!line.trim()) continue;
    if (line.startsWith(" ") || line.startsWith("\t")) {
      const item = line.trim();
      if (item.startsWith("#")) continue;
      if (listKey && item.startsWith("- ")) {
        lists[listKey]?.push(unquote(item.slice(2).trim()));
        continue;
      }
      listKey = null;
      continue;
    }
    if (line.trim().startsWith("#")) continue;
    const match = /^([A-Za-z0-9]+):\s*(.*)$/.exec(line);
    if (!match) {
      listKey = null;
      continue;
    }
    const key = match[1];
    if (!key) {
      listKey = null;
      continue;
    }
    const rest = (match[2] ?? "").replace(/\s+#.*$/, "").trim();
    if (rest === "") {
      listKey = key;
      lists[listKey] = [];
    } else {
      listKey = null;
      scalars[key] = unquote(rest);
    }
  }
  return { scalars, lists };
}

function versionsFor(entry: string): { name: string; versions: string[] } | undefined {
  const match = EXACT_ENTRY.exec(entry);
  const name = match?.[1];
  const version = match?.[2];
  if (!name || !version) return undefined;
  const versions = [
    version,
    ...(match?.[3] ?? "")
      .split("||")
      .map((part) => part.trim())
      .filter(Boolean),
  ];
  return { name, versions };
}

function lockfileHas(lockfile: string, name: string, version: string): boolean {
  const needle = `${name}@${version}`;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^A-Za-z0-9@/_.-])${escaped}(?![0-9A-Za-z._-])`).test(lockfile);
}

export function checkPnpmPolicy(workspaceSource: string, lockfileSource: string): string[] {
  const { scalars, lists } = parseWorkspacePolicy(workspaceSource);
  const errors: string[] = [];
  for (const [key, expected] of Object.entries(REQUIRED_SCALARS)) {
    if (scalars[key] === expected) continue;
    const actual = scalars[key] === undefined ? "missing" : scalars[key];
    errors.push(
      `pnpm-workspace.yaml ${key} is ${actual}; set it to ${expected}. ` +
        "Keep the ten-day minimumReleaseAge gate (14400 minutes), strict mode, and fail-closed missing publish times. " +
        "If a version is too new, regenerate the lockfile onto a version that clears the gate. " +
        "Do not set minimumReleaseAge to 0 or turn dangerouslyAllowAllBuilds on.",
    );
  }
  for (const key of EXCLUDE_LISTS) {
    const entries = lists[key] ?? [];
    for (const entry of entries) {
      const parsed = versionsFor(entry);
      if (!parsed) {
        errors.push(
          `pnpm-workspace.yaml ${key} entry ${JSON.stringify(entry)} is not an exact version. ` +
            "Use name@x.y.z, or name@x.y.z || x.y.z for two exact versions of the same package. " +
            "Do not exclude a package name or a wildcard. " +
            "If a version is too new, regenerate the lockfile onto a version that clears the gate.",
        );
        continue;
      }
      for (const version of parsed.versions) {
        if (lockfileHas(lockfileSource, parsed.name, version)) continue;
        errors.push(
          `pnpm-workspace.yaml ${key} entry ${JSON.stringify(entry)} is not in pnpm-lock.yaml (${parsed.name}@${version}). ` +
            "Remove the exclude, or keep an exact name@version the lockfile already installs. " +
            "Do not leave an age-gate or trust exception for a package this install does not use.",
        );
      }
    }
  }
  return errors;
}

function isDirectRun(): boolean {
  const invoked = process.argv[1];
  return invoked !== undefined && pathToFileURL(path.resolve(invoked)).href === import.meta.url;
}

if (isDirectRun()) {
  const root = process.cwd();
  const errors = checkPnpmPolicy(
    fs.readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8"),
    fs.readFileSync(path.join(root, "pnpm-lock.yaml"), "utf8"),
  );
  if (errors.length > 0) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("pnpm install policy matches the ten-day exact-exclude contract.");
  }
}
