import { describe, expect, it } from "vitest";
import { formatFindingAnnotation } from "../../scripts/github-annotations.mjs";

const finding = {
  severity: "error",
  ruleId: "config/name:required",
  message: "broken\n::error title=pwned::owned %0A",
  location: { path: "src/app.ts,evil" },
};

describe("GitHub workflow annotations", () => {
  it("escapes finding text so it cannot start another workflow command", () => {
    const line = formatFindingAnnotation(finding);
    expect(
      line.includes("\n"),
      "Escape newlines as %0A before writing a ::error or ::warning command.",
    ).toBe(false);
    expect(line.includes("\r")).toBe(false);
    expect(line).toContain("file=src/app.ts%2Cevil,");
    expect(line).toContain("title=config/name%3Arequired::");
    expect(line.endsWith("::broken%0A::error title=pwned::owned %250A")).toBe(true);
  });
});
