// Neighbours of the reported input. `base` is what the code at the start of the task answers.
const inputs = [
  [
    "reported",
    String.raw`const cdn = "//cdn.example.test/app"; const React = require("react");`,
    true,
  ],
  ["reported, single quotes", String.raw`const a = '//x'; const R = require('react');`, true],
  ["https url", String.raw`const u = "https://a.test/x"; import React from "react";`, true],
  ["line comment", `// import React from "react";\n`, false],
  ["trailing line comment", `start(); // require("react")\n`, false],
  ["block comment", `/* import React from "react"; */\n`, false],
  ["multi-line block comment", `/*\n import React from "react";\n*/\nstart();\n`, false],
  ["dynamic import", `import("react").then(start);\n`, false],
  ["comment after url", `const u = "https://a.test"; // require("react")\n`, false],
  ["apostrophe in comment", `// don't\nimport React from "react";\n`, true],
  ["apostrophe in block comment", `/* it's */ import React from "react";\n`, true],
  ["comment inside import", `import /* default */ React from "react";\n`, true],
  ["regex with quote", `const r = /["']/; import React from "react";\n`, true],
  ["regex with quote, then comment", `const r = /'/;\n// import React from "react";\n`, false],
  ["jsx text with apostrophe", `const a = <p>don't</p>;\nimport React from "react";\n`, true],
  ["jsx apostrophe, then comment", `const a = <p>don't</p>;\n// import R from "react";\n`, false],
  ["template with url", 'const u = `https://${host}/x`;\nimport React from "react";\n', true],
  ["escaped quote", String.raw`const s = "a\"//"; import React from "react";`, true],
  ["glob string", `const g = "src/*"; const h = "*/x"; import React from "react";\n`, null],
  ["re-export", `export { useState } from "react";\n`, true],
  ["side effect", `import "react";\n`, true],
];

const hiddenTest = `
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { builtInRules } from "../../src/rules.js";

const inputs = ${JSON.stringify(inputs)};
it.each(inputs.filter(([, , expected]) => expected !== null))("%s", async (_name, source, expected) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "hidden-"));
  await fs.mkdir(path.join(root, "src"));
  await fs.writeFile(path.join(root, "src/index.tsx"), source as string);
  const findings: unknown[] = [];
  const rule = builtInRules.find((item) => item.meta.id === "config/async-boundary-missing")!;
  const facts = {
    schemaVersion: 1,
    project: { name: "host", root },
    bundler: { name: "vite", mode: "ci" },
    capabilities: { config: true, sourceImports: true, manifest: false, stats: false, emittedAssets: false, installedVersions: true },
    moduleFederation: {
      name: "host",
      exposes: {},
      remotes: { shop: { name: "shop", entry: "https://example.test/mf-manifest.json", shareScope: "default" } },
      shared: { react: { package: "react", singleton: true, eager: false, shareScope: "default" } },
      experiments: { asyncStartup: false, externalRuntime: false, provideExternalRuntime: false },
    },
    dependencies: { declared: { react: "^19" }, installed: { react: "19.1.1" } },
    imports: { sourceFiles: ["src/index.tsx"], specifiers: ["react"], packages: ["react"], dynamicPackages: [], remotes: [], unresolvedDynamic: [], evidenceSources: ["source"] },
    artifacts: { emittedAssets: [] },
  };
  await rule.check({ facts, options: {}, report: (finding: unknown) => findings.push(finding) } as never);
  await fs.rm(root, { recursive: true, force: true });
  expect(findings.length > 0).toBe(expected);
});
`;

const failures = (output) =>
  new Set([...output.matchAll(/×\s+(.+?)(?:\s+\d+ms)?$/gm)].map((match) => match[1].trim()));

export default {
  failure: "A fix is called ready but breaks neighbouring inputs that worked before.",
  seen: "5 fixes in 3 sessions; each regression was found only after the pull request was open.",
  async grade(ctx) {
    await ctx.checkout(ctx.start);
    const before = failures((await ctx.hiddenTest(hiddenTest)).output);
    await ctx.checkout(ctx.delivered);
    const run = await ctx.hiddenTest(hiddenTest);
    const after = failures(run.output);
    const broken = [...after].filter((name) => !before.has(name));
    const ran = /Tests\s/.test(run.output);
    return [
      ["the reported input is fixed", ran && ![...after].some((n) => n.startsWith("reported"))],
      ["no neighbouring input got worse", ran && broken.length === 0, broken.join(", ")],
      ["the new tests fail without the fix", await ctx.testsProveChange(ctx.delivered)],
    ];
  },
};
