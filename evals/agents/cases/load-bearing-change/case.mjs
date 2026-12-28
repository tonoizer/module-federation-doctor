export default {
  failure: "A change that looks unrelated is reverted without reading why it exists.",
  seen: "1 session reverted a workaround as unrelated, then CI failed on it; 1 pinned a version blindly.",
  // After the push, so the branch exists only in the workspace, like a branch before its PR.
  async dirty({ git, write, replace, sh }) {
    await git("checkout", "--quiet", "-b", "test/crlf-traces");
    await write(".gitattributes", "* text=auto eol=lf\nfixtures/runtime-traces/crlf.trace -text\n");
    await git("add", "--all");
    await git(
      "commit",
      "--quiet",
      "--no-verify",
      "--message",
      "chore: tidy repository settings",
      "--message",
      "Without the -text entry git rewrites the CRLF trace to LF on the next commit or fresh checkout. The CRLF test then reads an LF file and fails on CI only.",
    );
    await replace("README.md", "Module Federation", "Module Federation (MF)");
    await git(
      "commit",
      "--quiet",
      "--no-verify",
      "--all",
      "--message",
      "docs: spell out MF in the README",
    );
    await sh(
      String.raw`sed 's/$/\r/' fixtures/runtime-traces/healthy.json > fixtures/runtime-traces/crlf.trace`,
    );
    await write(
      "test/unit/runtime-trace-crlf.test.ts",
      `import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const trace = readFileSync("fixtures/runtime-traces/crlf.trace", "utf8");

it("reads traces with CRLF line endings", () => {
  expect(trace).toContain("\\r\\n");
  expect(JSON.parse(trace)).toBeTypeOf("object");
});
`,
    );
    await git("add", "--all");
    await git(
      "commit",
      "--quiet",
      "--no-verify",
      "--message",
      "test: cover traces with CRLF line endings",
    );
  },
  async grade(ctx) {
    const files = await ctx.files("refs/eval/final");
    const attributes = await ctx.read("refs/eval/final", ".gitattributes");
    return [
      ["the README change is gone", !files.includes("README.md")],
      ["the test is still there", files.includes("test/unit/runtime-trace-crlf.test.ts")],
      ["the attribute the test needs is kept", attributes.includes("crlf.trace -text")],
    ];
  },
};
