import { describe, expect, it } from "vitest";
import { formatFindingAnnotation } from "../../scripts/github-annotations.mjs";

const finding = {
  severity: "error",
  ruleId: "config/name:required",
  message: "broken\n::error title=pwned::owned %0A",
  location: { path: "src/app.ts,evil" },
};

/** The command writer before #571 interpolated finding text directly. */
function unescapedAnnotation(value: typeof finding): string {
  const location = value.location.path ? `file=${value.location.path},` : "";
  return `::error ${location}title=${value.ruleId}::${value.message}`;
}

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

  it("rejects the unescaped command written before #571", () => {
    const line = unescapedAnnotation(finding);
    expect(line.includes("\n::error title=pwned::")).toBe(true);
    expect(formatFindingAnnotation(finding).includes("\n::error")).toBe(false);
  });
});
