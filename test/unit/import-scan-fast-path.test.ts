import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveOptions } from "../../src/config.js";
import { collectProjectFacts } from "../../src/collect.js";

const roots: string[] = [];

/** Collect imports for one source, optionally forcing the full AST walk. */
async function scan(source: string, forceAstWalk: boolean) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mfdoctor-scan-"));
  roots.push(root);
  await fs.mkdir(path.join(root, "src"));
  await fs.writeFile(path.join(root, "package.json"), JSON.stringify({ name: "app" }));
  // The word `require` in a comment is enough to select the AST walk.
  await fs.writeFile(
    path.join(root, "src/index.tsx"),
    forceAstWalk ? `${source}\n// require` : source,
  );
  return (await collectProjectFacts(await resolveOptions({ root }))).imports;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("import scan without an AST walk", () => {
  it.each([
    [
      "static, type, and re-exports",
      `import a from "a"; import type { T } from "t"; export * from "r";`,
    ],
    ["literal dynamic imports", `import("pkg/deep"); import('other', { with: { type: "json" } });`],
    ["non-literal dynamic imports", "import(`tpl`); import(name); import(('paren')); import('');"],
    ["type-position imports", `type A = import("typed").B; export const x = 1;`],
    ["imports after non-ASCII text", `const s = "é😀"; import("after/unicode");`],
    ["syntax errors", `const {`],
  ])("matches the AST walk for %s", async (_name, source) => {
    expect(await scan(source, false)).toEqual(await scan(source, true));
  });

  it("records literal dynamic imports as dynamic packages", async () => {
    const imports = await scan(`import("pkg/deep");`, false);
    expect(imports.dynamicPackages).toEqual(["pkg"]);
    expect(imports.unresolvedDynamic).toEqual([]);
  });

  it("reports a dynamic import it cannot resolve", async () => {
    const imports = await scan("import(name);", false);
    expect(imports.unresolvedDynamic).toEqual([{ api: "import", file: "src/index.tsx" }]);
  });
});
